"""Order source discovery must use the geometric catalog, not vector-row lists.

``catalog_sheet`` returns an ``OperationalSheetCatalog``. The vector helper
``_available_operation_sources`` iterates compiled rows. Opening the operational
files tab used to pass the catalog into that helper.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from almdina_erp.almdina_erp.application.cnc.program import compile_sheet_program
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import catalog_rows_from_program
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import normalize_profile
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    SOURCE_CUT,
    SOURCE_GROOVE,
    SOURCE_HANDLE,
    SOURCE_LINER,
    SOURCE_OUT,
    SOURCE_SELECTED,
    build_initial_associations,
    source_of,
)
from almdina_erp.almdina_erp.domain.cnc.operational_file import (
    SYSTEM_PLAN_SOURCE,
    UPLOADED_PLAN_SOURCE,
    ApprovedPlanRef,
    OperationalSheetCatalog,
    catalog_sheet,
)
from almdina_erp.almdina_erp.domain.cnc.order_operational_settings import (
    seed_order_settings,
    visible_order_sources,
    visible_source_keys,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import PERIMETER_JOIN_CONNECTED, PERIMETER_JOIN_SEPARATE
from almdina_erp.almdina_erp.services import cnc_operational_file_service as service


def _rect(x, y, width, height):
    return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]


def _cut(instance_id, sheet_no=1):
    return {
        "piece_instance_id": instance_id,
        "label": instance_id,
        "sheet_no": sheet_no,
        "extra_liner": 0,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "outer": _rect(40, 40, 300, 400),
            "holes": [],
        },
    }


def _system_groove(instance_id, sheet_no):
    piece = _cut(instance_id, sheet_no)
    piece["extra_back_groove"] = 1
    return piece


def _uploaded_groove(instance_id, sheet_no):
    piece = _cut(instance_id, sheet_no)
    piece["overlays"] = [
        {
            "kind": "back_groove",
            "layer": "Rear Groove",
            "geometry": {"holes": [[0, 0], [10, 0], [10, 8]]},
        }
    ]
    return piece


def _snapshot():
    return {
        "kerf_mm": 5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "sheets": [
            {
                "sheet_no": 1,
                "full_width_cm": 122,
                "full_length_cm": 244,
                "applied_trim_width_cm": 0,
                "applied_trim_length_cm": 0,
            },
            {
                "sheet_no": 2,
                "full_width_cm": 122,
                "full_length_cm": 244,
                "applied_trim_width_cm": 0,
                "applied_trim_length_cm": 0,
            },
        ],
    }


def _order():
    return SimpleNamespace(name="DCO-ORDER-1")


def _plan(source_type):
    return ApprovedPlanRef("PLAN-1", 3, source_type, "Approved")


def _bind(monkeypatch, pieces, *, source_type=SYSTEM_PLAN_SOURCE, stored=None, writes=None):
    box = {"row": stored}

    def read(_order_name):
        return box["row"]

    def write(_order_name, payload):
        if writes is not None:
            writes.append(payload)
        box["row"] = dict(payload)
        return box["row"]

    monkeypatch.setattr(service, "placed_piece_views", lambda _order: list(pieces))
    monkeypatch.setattr(service, "approved_plan_ref", lambda _order: _plan(source_type))
    monkeypatch.setattr(service, "approved_plan_snapshot", lambda _order: _snapshot())
    monkeypatch.setattr(service, "saved_operational_files", lambda _order_name: [])
    monkeypatch.setattr(service, "legacy_factory_operation_defaults", lambda: {})
    monkeypatch.setattr(service, "factory_cnc_operation_default_rows", lambda: [])
    monkeypatch.setattr(service, "factory_default_operational_machine", lambda: "")
    monkeypatch.setattr(service, "known_tool_presets", lambda: {})
    monkeypatch.setattr(service, "list_cnc_machines", lambda: [])
    monkeypatch.setattr(service, "machining_profile_catalog", lambda: [])
    monkeypatch.setattr(service, "known_tool_presets", lambda: {})
    monkeypatch.setattr(
        service,
        "machine_profile_view",
        lambda: {"production_approved": False, "source_note": "", "fingerprint_payload": {}},
    )
    monkeypatch.setattr(service, "read_order_operational_settings", read)
    monkeypatch.setattr(service, "write_order_operational_settings", write)
    monkeypatch.setattr(service, "doctype_has_capability", lambda *_args, **_kwargs: False)
    monkeypatch.setattr(service, "document_has_capability", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(
        service,
        "manufacturing_source",
        lambda _order: {"source_type": source_type, "saw_center_status": "Absent", "dxf_path": ""},
    )
    monkeypatch.setattr(service, "_authorized_order", lambda *_args, **_kwargs: _order())
    return box


def test_real_catalog_is_not_iterable_as_vector_rows():
    pieces = [_cut("A")]
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=False)
    assert isinstance(catalog, OperationalSheetCatalog)
    with pytest.raises(TypeError, match="not iterable"):
        service._available_operation_sources(catalog)
    assert catalog.operations == (SOURCE_CUT,)


def test_present_keys_use_catalog_operations_for_one_and_many_sheets(monkeypatch):
    monkeypatch.setattr(service, "compile_sheet_program", lambda **_kwargs: (_ for _ in ()).throw(AssertionError("toolpath")))
    one = [_cut("A")]
    monkeypatch.setattr(service, "placed_piece_views", lambda _order: one)
    assert service._present_operation_keys(_order()) == {SOURCE_CUT}

    many = [_cut("A", 1), _system_groove("B", 2), _cut("C", 2)]
    monkeypatch.setattr(service, "placed_piece_views", lambda _order: many)
    present = service._present_operation_keys(_order())
    assert present == {SOURCE_CUT, SOURCE_GROOVE}
    assert SOURCE_OUT not in present
    assert SOURCE_SELECTED not in present
    assert SOURCE_LINER not in present
    assert SOURCE_HANDLE not in present


@pytest.mark.parametrize(
    ("pieces", "source_type"),
    [
        ([_cut("A")], SYSTEM_PLAN_SOURCE),
        ([_cut("A")], UPLOADED_PLAN_SOURCE),
        ([_cut("A", 1), _system_groove("B", 2)], SYSTEM_PLAN_SOURCE),
        ([_cut("A", 1), _uploaded_groove("B", 2)], UPLOADED_PLAN_SOURCE),
        ([_cut("A", 1), _cut("B", 2)], SYSTEM_PLAN_SOURCE),
    ],
)
def test_order_visibility_follows_real_catalog_geometry(monkeypatch, pieces, source_type):
    monkeypatch.setattr(service, "placed_piece_views", lambda _order: pieces)
    monkeypatch.setattr(service, "compile_sheet_program", lambda **_kwargs: (_ for _ in ()).throw(AssertionError("toolpath")))
    present = service._present_operation_keys(_order())
    visible = visible_source_keys(present)
    assert SOURCE_CUT in present
    assert SOURCE_OUT not in present
    assert SOURCE_OUT in visible
    assert SOURCE_SELECTED not in present
    assert visible[-1] == SOURCE_SELECTED
    has_groove = any(
        piece.get("extra_back_groove") or any(
            isinstance(overlay, dict) and overlay.get("kind") == "back_groove"
            for overlay in piece.get("overlays") or []
        )
        for piece in pieces
    )
    if has_groove:
        assert SOURCE_GROOVE in present
        assert SOURCE_GROOVE in visible
    else:
        assert SOURCE_GROOVE not in present
        assert SOURCE_GROOVE not in visible
    assert source_type in {SYSTEM_PLAN_SOURCE, UPLOADED_PLAN_SOURCE}


def test_hidden_custom_source_survives_real_catalog_resolution(monkeypatch):
    pieces = [_cut("A")]
    stored = seed_order_settings([], {}, machine="CNC-01")
    stored["settings_revision"] = 4
    stored["initialized"] = True
    liner = next(row for row in stored["sources"] if row["source_key"] == SOURCE_LINER)
    liner["default_name"] = "my liner"
    liner["local_values"] = {"final_depth_mm": 4, "tool_values": {"feed_rate_mm_min": 20}}
    writes = []
    _bind(monkeypatch, pieces, stored=stored, writes=writes)
    monkeypatch.setattr(service, "compile_sheet_program", lambda **_kwargs: (_ for _ in ()).throw(AssertionError("toolpath")))
    resolved = service._effective_order_settings(_order(), persist_if_missing=False)
    kept = next(row for row in resolved["sources"] if row["source_key"] == SOURCE_LINER)
    assert kept["hidden"] is True
    assert kept["default_name"] == "my liner"
    assert kept["local_values"]["final_depth_mm"] == 4
    visible = [row["source_key"] for row in visible_order_sources(resolved)]
    assert visible == [SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    assert writes == []


def test_workspace_open_reads_catalog_operations(monkeypatch):
    pieces = [_cut("A", 1), _system_groove("B", 2)]
    writes = []
    _bind(monkeypatch, pieces, writes=writes)
    monkeypatch.setattr(service, "compile_sheet_program", lambda **_kwargs: (_ for _ in ()).throw(AssertionError("toolpath")))
    workspace = service.get_cnc_operational_workspace("DCO-ORDER-1")
    assert workspace["eligible"] is True
    keys = {row["source_key"]: row for row in workspace["operation_defaults"]}
    assert keys[SOURCE_CUT]["hidden"] is False
    assert keys[SOURCE_GROOVE]["hidden"] is False
    assert keys[SOURCE_OUT]["hidden"] is False
    assert keys[SOURCE_SELECTED]["hidden"] is False
    assert keys[SOURCE_LINER]["hidden"] is True
    assert writes == []


def test_order_settings_round_trip_uses_catalog_operations(monkeypatch):
    pieces = [_uploaded_groove("A", 1)]
    writes = []
    box = _bind(monkeypatch, pieces, source_type=UPLOADED_PLAN_SOURCE, writes=writes)
    monkeypatch.setattr(
        service,
        "known_tool_presets",
        lambda: {
            "T9": {
                "tool_name": "6 mm cutter",
                "tool_number": "9",
                "tool_diameter_mm": 6,
                "rate_units": "mm/min",
                "feed_rate_mm_min": 3000,
            }
        },
    )
    opened = service.get_cnc_order_operational_settings("DCO-ORDER-1")
    visible = [row["source_key"] for row in opened["sources"]]
    assert visible == [SOURCE_GROOVE, SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    assert opened["presets"] == [
        {
            "name": "T9",
            "preset_name": "T9",
            "tool_name": "6 mm cutter",
            "tool_number": "9",
            "tool_diameter_mm": 6,
            "final_depth_mm": None,
            "spindle_speed_rpm": None,
            "feed_rate_mm_min": 3000,
            "plunge_rate_mm_min": None,
            "pass_depth_mm": None,
            "enabled": True,
            "tool_type": "",
            "tool_units": "",
            "rate_units": "mm/min",
            "notes": "",
            "description": "6 mm cutter",
            "diameter_mm": 6,
            "stepdown_mm": None,
            "final_tool_offset_mm": None,
            "stepover_size_mm": None,
            "stepover_percent": None,
            "feed_rate_mm_sec": None,
            "plunge_rate_mm_sec": None,
        }
    ]
    assert writes
    submitted = {
        "cnc_machine": "",
        "perimeter_join_mode": "separate",
        "sources": [
            {
                "source_key": row["source_key"],
                "default_name": "saved " + row["source_key"],
                "profile_id": "",
                "local_values": {"final_depth_mm": 6},
            }
            for row in opened["sources"]
        ],
    }
    saved = service.save_cnc_order_operational_settings(
        "DCO-ORDER-1",
        submitted,
        base_revision=opened["settings_revision"],
    )
    assert [row["default_name"] for row in saved["sources"]] == [
        "saved " + key for key in visible
    ]
    stored_liner = next(row for row in box["row"]["sources"] if row["source_key"] == SOURCE_LINER)
    assert stored_liner["hidden"] is True


def test_compiled_vector_rows_still_feed_sheet_provision_filter():
    pieces = [_cut("A"), _system_groove("B", 1)]
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=False)
    program = compile_sheet_program(
        sheet_no=1,
        pieces=pieces,
        snapshot=_snapshot(),
        operation_presets={},
        path_overrides={},
        operation_order=list(catalog.operations),
        known_presets={},
        perimeter_join_mode="separate",
    )
    rows = catalog_rows_from_program(program)
    assert rows and all(isinstance(row, dict) for row in rows)
    available = service._available_operation_sources(rows)
    assert available == {SOURCE_CUT, SOURCE_GROOVE}
    assert SOURCE_OUT not in available
    drafted = build_initial_associations(
        [
            {"source_key": SOURCE_GROOVE, "default_name": "rear", "profile_id": "profile:groove", "local_values": {"final_depth_mm": 5}},
            {"source_key": SOURCE_CUT, "default_name": "cut", "profile_id": "profile:cut", "local_values": {"final_depth_mm": 18}},
            {"source_key": SOURCE_OUT, "default_name": "out", "profile_id": "profile:out"},
            {"source_key": SOURCE_SELECTED, "default_name": "selected", "profile_id": "profile:cut"},
        ],
        available,
    )
    assert [row["selection"]["operation_key"] for row in drafted] == [SOURCE_GROOVE, SOURCE_CUT]


def test_provision_and_restore_pass_the_catalog_boundary(monkeypatch):
    pieces = [_cut("A")]
    writes = []
    saved_sheets = []
    _bind(monkeypatch, pieces, writes=writes)
    monkeypatch.setattr(service, "save_sheet", lambda name, prepared, expected_revision=0: saved_sheets.append(prepared) or "FILE-1")
    provisioned = service.provision_cnc_sheet_operations("DCO-ORDER-1", 1)
    assert provisioned["eligible"] is True
    assert saved_sheets
    assert saved_sheets[-1]["operation_defaults_initialized"] == 1
    assert any(payload.get("initialized") for payload in writes)

    saved_sheets.clear()
    monkeypatch.setattr(
        service,
        "_existing_sheet",
        lambda *_args, **_kwargs: {
            "name": "FILE-1",
            "operation_defaults_initialized": 1,
            "settings_revision": 1,
            "perimeter_join_mode": "connected",
            "vector_associations": [
                {
                    "association_id": "manual",
                    "name": "Selected",
                    "profile_id": "",
                    "selection": {"kind": "selected_vectors"},
                    "vector_ids": ["v1"],
                }
            ],
            "toolpath_snapshots": [],
            "cnc_machine": "",
        },
    )
    restored = service.restore_cnc_sheet_from_order("DCO-ORDER-1", 1, base_revision=1)
    assert restored["eligible"] is True
    assert saved_sheets
    assert saved_sheets[-1]["perimeter_join_mode"] == "separate"
    assert saved_sheets[-1]["vector_associations_json"] == []


def test_restore_uses_order_tool_snapshot_instead_of_stale_sheet_profile(monkeypatch):
    pieces = [_cut("A")]
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=False)
    old_tool = {
        "tool_name": "Old sheet description",
        "tool_number": "9",
        "tool_diameter_mm": 5,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 8000,
        "plunge_rate_mm_min": 1500,
        "pass_depth_mm": 4,
        "enabled": True,
    }
    order_tool = {**old_tool, "tool_name": "Approved order description"}
    old_profile = normalize_profile(
        {"profile_id": "profile:cut", "name": "Cut", "tool_preset": "T9", "final_depth_mm": 8, "safe_z_mm": 20, "home_x_mm": 0, "home_y_mm": 0, "home_z_mm": 20},
        known_tools={"T9": old_tool},
    )
    order_profile = normalize_profile(
        {"profile_id": "profile:cut", "name": "Cut", "tool_preset": "T9", "final_depth_mm": 11, "safe_z_mm": 21, "home_x_mm": 0, "home_y_mm": 0, "home_z_mm": 21},
        known_tools={"T9": order_tool},
    )
    settings = {
        "sources": [{
            "source_key": SOURCE_CUT,
            "default_name": "Approved cut",
            "profile_id": "profile:cut",
            "local_values": {
                "profile_id": "profile:cut",
                "tool_preset": "T9",
                "final_depth_mm": 11,
                "safe_z_mm": 21,
                "home_x_mm": 0,
                "home_y_mm": 0,
                "home_z_mm": 21,
                "tool_values": order_profile["tool_values"],
            },
        }],
    }
    association = {
        "association_id": "association:cut",
        "name": "Approved cut",
        "profile_id": "profile:cut",
        "selection": {"kind": "layer", "operation_key": SOURCE_CUT},
        "local_values": settings["sources"][0]["local_values"],
    }
    monkeypatch.setattr(service, "machining_profile_catalog", lambda: [order_profile])
    monkeypatch.setattr(service, "known_tool_presets", lambda: {"T9": order_tool})
    profiles = service._restore_profile_rows(settings, [association])
    accepted_profiles, accepted = service._accept_rows(
        {"machining_profiles": [old_profile]},
        catalog=catalog_rows_from_program(compile_sheet_program(
            sheet_no=1,
            pieces=pieces,
            snapshot=_snapshot(),
            operation_presets={},
            path_overrides={},
            operation_order=list(catalog.operations),
            known_presets={},
            perimeter_join_mode="separate",
        )),
        associations=[association],
        snapshots=[],
        profile_rows=profiles,
        trusted_profiles=profiles,
    )
    assert accepted_profiles[0]["tool_values"]["description"] == "Approved order description"
    assert accepted[0]["local_values"]["final_depth_mm"] == 11


@pytest.mark.parametrize(("action", "order_machine", "source_order"), [
    ("restore", "CNC-DEFAULT", (SOURCE_CUT, SOURCE_OUT)),
    ("restore", "", (SOURCE_CUT, SOURCE_OUT)),
    ("provision", "CNC-DEFAULT", (SOURCE_CUT, SOURCE_OUT)),
    pytest.param("restore", "", (SOURCE_GROOVE, SOURCE_CUT, SOURCE_OUT), id="groove-before-cuts"),
    pytest.param("restore", "", (SOURCE_OUT, SOURCE_GROOVE, SOURCE_CUT), id="out-before-groove"),
    pytest.param("restore", "", (SOURCE_CUT, SOURCE_GROOVE, SOURCE_OUT), id="in-before-groove"),
    pytest.param("restore", "", (SOURCE_CUT, SOURCE_OUT, SOURCE_GROOVE), id="both-before-groove"),
    pytest.param("restore", "", (SOURCE_CUT, SOURCE_GROOVE), id="in-before-groove-without-out"),
])
def test_sheet_operations_use_order_perimeter_and_cut_order(monkeypatch, action, order_machine, source_order):
    has_groove = SOURCE_GROOVE in source_order
    connected = SOURCE_OUT in source_order
    join_mode = PERIMETER_JOIN_CONNECTED if connected else PERIMETER_JOIN_SEPARATE
    cut_early = has_groove and source_order.index(SOURCE_CUT) < source_order.index(SOURCE_GROOVE)
    perimeter_early = connected and has_groove and source_order.index(SOURCE_OUT) < source_order.index(SOURCE_GROOVE)
    adjacent = _cut("B")
    # A full kerf gap leaves a shared interior cut and a connected outer contour.
    adjacent["geometry"]["outer"] = _rect(345, 40, 250, 200)
    profile = {
        "profile_id": "profile:cut",
        "name": "Cut profile",
        "tool_preset": "T9",
        "final_depth_mm": 8,
        "safe_z_mm": 20,
        "home_x_mm": 0,
        "home_y_mm": 0,
        "home_z_mm": 20,
    }
    settings = seed_order_settings(
        [{"source_key": key, "profile_id": profile["profile_id"]} for key in source_order],
        {profile["profile_id"]: profile},
        machine=order_machine,
    )
    settings.update(
        initialized=True,
        settings_revision=1,
        perimeter_join_mode=join_mode,
    )
    tool = {
        "tool_name": "Test cutter",
        "tool_number": "9",
        "tool_diameter_mm": 5,
        "final_depth_mm": 8,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 8000,
        "plunge_rate_mm_min": 1500,
        "pass_depth_mm": 4,
        "enabled": True,
    }
    first_piece = _system_groove("A", 1) if has_groove else _cut("A")
    if has_groove:
        first_piece.update(
            original_width_cm=30,
            original_length_cm=40,
            x_mm=40,
            y_mm=40,
            back_groove_reference_side="edge_width_bottom",
            back_groove_offset_cm=2,
            back_groove_width_cm=1.8,
        )
    _bind(monkeypatch, [first_piece, adjacent], stored=settings)
    monkeypatch.setattr(service, "machining_profile_catalog", lambda: [profile])
    monkeypatch.setattr(service, "known_tool_presets", lambda: {"T9": tool})
    machines = {
        name: {
            "name": name,
            "enabled": True,
            "width_cm": 130,
            "length_cm": 280,
            "work_zero_position": "Bottom Left",
            "width_stop_side": "Right Side",
            "length_stop_side": "Top Side",
            "post_processor": "ima_wh_ncstudio",
        }
        for name in ("CNC-DEFAULT", "CNC-OLD")
    }
    monkeypatch.setattr(service, "get_cnc_machine", machines.get)
    monkeypatch.setattr(service, "list_cnc_machines", lambda: list(machines.values()))
    saved = {
        "name": "FILE-1",
        "cutting_plan": "PLAN-1",
        "plan_revision": 3,
        "sheet_no": 1,
        "settings_revision": 19,
        "operation_defaults_initialized": int(action == "restore"),
        "perimeter_join_mode": "separate",
        "cnc_machine": "CNC-OLD" if action == "restore" else "",
    }
    if has_groove:
        # The old sheet's OUT order must not be used to validate the replacement.
        saved["perimeter_join_mode"] = PERIMETER_JOIN_CONNECTED
        saved["perimeter_cut_early_confirmed"] = int(perimeter_early)
        saved["operations"] = [
            {"operation_key": key, "sequence": index}
            for index, key in enumerate((SOURCE_OUT, SOURCE_GROOVE, SOURCE_CUT), start=1)
        ]
    monkeypatch.setattr(service, "_existing_sheet", lambda *_args: saved)
    writes = []

    def save_sheet(name, prepared, *, expected_revision):
        writes.append((name, prepared, expected_revision))
        return name

    monkeypatch.setattr(service, "save_sheet", save_sheet)
    endpoint = (
        service.restore_cnc_sheet_from_order
        if action == "restore"
        else service.provision_cnc_sheet_operations
    )
    if has_groove:
        def throw(message, exception):
            raise exception(message)

        monkeypatch.setattr(service.frappe, "throw", throw)
        monkeypatch.setattr(service, "_", lambda message: message)
    if cut_early or perimeter_early:
        response = {}
        monkeypatch.setattr(service.frappe, "local", SimpleNamespace(response=response))
        monkeypatch.setattr(service.frappe, "logger", lambda *args, **kwargs: SimpleNamespace(
            setLevel=lambda _level: None, info=lambda _event: None,
        ))
        with pytest.raises(service.frappe.ValidationError, match="Confirm the warning"):
            endpoint("DCO-ORDER-1", 1, viewed_plan_token="PLAN-1::3", base_revision=19)
        assert not writes
        warning = response["almdina_error"]
        assert warning["operation"] == "restore_cnc_sheet_from_order"
        assert warning["outcome"] == "rejected"
        expected_codes = set()
        if cut_early:
            expected_codes.add("CUT_PATH_EARLY_UNCONFIRMED")
        if perimeter_early:
            expected_codes.add("PERIMETER_CUT_EARLY_UNCONFIRMED")
        assert {issue["code"] for issue in warning["issues"]} == expected_codes
        if cut_early and perimeter_early:
            # Reproduce the previous UI request after the user pressed Continue.
            with pytest.raises(service.frappe.ValidationError, match="saving a cut"):
                endpoint(
                    "DCO-ORDER-1", 1, viewed_plan_token="PLAN-1::3", base_revision=19,
                    perimeter_cut_early_confirmed=1,
                )
            assert not writes
        workspace = endpoint(
            "DCO-ORDER-1", 1, viewed_plan_token="PLAN-1::3", base_revision=19,
            perimeter_cut_early_confirmed=int(perimeter_early),
            **({"cut_path_early_confirmed": 1} if cut_early else {}),
        )
    else:
        workspace = endpoint("DCO-ORDER-1", 1, viewed_plan_token="PLAN-1::3", base_revision=19)

    assert workspace["eligible"] is True
    [(name, prepared, revision)] = writes
    assert (name, prepared["sheet_no"], revision) == ("FILE-1", 1, 19)
    assert prepared["perimeter_join_mode"] == join_mode
    assert prepared["cnc_machine"] == order_machine
    if order_machine:
        assert prepared["post_processor"] == "ima_wh_ncstudio"
        assert prepared["sheet_placement"]["horizontal_stop_side"] == "right"
        assert prepared["sheet_placement"]["vertical_stop_side"] == "top"
    else:
        assert prepared["sheet_placement"] == {}
    assert prepared["sheet_stops"] is None  # Uses the new machine's defaults.
    assert prepared["operation_defaults_initialized"] == 1
    associations = prepared["vector_associations_json"]
    assert [source_of(row) for row in associations] == list(source_order)
    if has_groove:
        assert [row["operation_key"] for row in prepared["operations"]] == list(source_order)
        assert prepared["perimeter_cut_early_confirmed"] is perimeter_early
        assert prepared["cut_path_early_confirmed"] is cut_early
    snapshots = prepared["toolpath_snapshots_json"]
    assert {row["association_id"] for row in snapshots} == {row["association_id"] for row in associations}


def test_order_uses_factory_machine_on_first_open_and_explicit_restore(monkeypatch):
    box = _bind(monkeypatch, [_cut("A")])
    defaults = {"machine": "CNC-FACTORY"}
    monkeypatch.setattr(service, "factory_default_operational_machine", lambda: defaults["machine"])
    monkeypatch.setattr(service, "get_cnc_machine", lambda name: {
        "name": name, "width_cm": 130, "length_cm": 280, "enabled": True,
    })
    opened = service.get_cnc_order_operational_settings("DCO-ORDER-1")
    assert opened["cnc_machine"] == box["row"]["cnc_machine"] == "CNC-FACTORY"
    assert opened["machine_size"] == "130 × 280 cm"

    defaults["machine"] = "CNC-NEW-DEFAULT"
    restored = service.get_cnc_order_operational_settings("DCO-ORDER-1", factory_seed=1)
    assert restored["cnc_machine"] == "CNC-NEW-DEFAULT"
    assert box["row"]["cnc_machine"] == "CNC-FACTORY"
    saved = service.save_cnc_order_operational_settings(
        "DCO-ORDER-1",
        {"cnc_machine": restored["cnc_machine"], "sources": restored["sources"]},
        base_revision=restored["settings_revision"],
    )
    assert saved["cnc_machine"] == box["row"]["cnc_machine"] == "CNC-NEW-DEFAULT"
