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
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    SOURCE_CUT,
    SOURCE_GROOVE,
    SOURCE_HANDLE,
    SOURCE_LINER,
    SOURCE_OUT,
    SOURCE_SELECTED,
    build_initial_associations,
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
    monkeypatch.setattr(service, "factory_operation_defaults", lambda: {})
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
    opened = service.get_cnc_order_operational_settings("DCO-ORDER-1")
    visible = [row["source_key"] for row in opened["sources"]]
    assert visible == [SOURCE_GROOVE, SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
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
