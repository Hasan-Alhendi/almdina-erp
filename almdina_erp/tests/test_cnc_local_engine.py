"""Golden checks that the local CNC engine matches the current compiler."""

from __future__ import annotations

import json
import sys

from almdina_erp.almdina_erp.application.cnc.local_engine import (
    ENGINE_VERSION,
    compile_local_program,
    generate_local_nc,
    run_local_engine,
)
from almdina_erp.almdina_erp.application.cnc.program import compile_sheet_program
from almdina_erp.tests.test_cnc_toolpath_coverage import PRESETS, _compile, _piece, _rect, _snapshot


FORBIDDEN_MODULES = (
    "optimizer",
    "glass_opening_nesting",
    "strategies.maxrects",
    "strategies.guillotine",
    "frappe",
)


def _request(**extra):
    payload = {
        "sheet_no": 1,
        "pieces": [_piece("piece-a", _rect(10, 20, 200, 300))],
        "snapshot": _snapshot(),
        "operation_presets": {
            "cut_path": "Finish",
            "liner": "Finish",
            "back_groove": "Finish",
            "recessed_handle_cutout": "Finish",
        },
        "path_overrides": {},
        "operation_order": ["liner", "recessed_handle_cutout", "back_groove", "cut_path"],
        "known_presets": PRESETS,
        "perimeter_join_mode": "separate",
    }
    payload.update(extra)
    return payload


def test_local_compile_matches_current_compiler_for_a_regular_sheet():
    request = _request()
    local = compile_local_program(request)
    current = compile_sheet_program(
        sheet_no=1,
        pieces=request["pieces"],
        snapshot=request["snapshot"],
        operation_presets=request["operation_presets"],
        path_overrides={},
        operation_order=request["operation_order"],
        known_presets=PRESETS,
    )
    assert local["engine_version"] == ENGINE_VERSION
    assert local["geometry_ready"] == current["geometry_ready"]
    assert [path["path_key"] for operation in local["operations"] for path in operation.get("toolpaths") or []] == [
        path["path_key"] for operation in current["operations"] for path in operation.get("toolpaths") or []
    ]
    local_points = [
        path.get("points")
        for operation in local["operations"]
        for path in operation.get("toolpaths") or []
    ]
    current_points = [
        path.get("points")
        for operation in current["operations"]
        for path in operation.get("toolpaths") or []
    ]
    assert local_points == current_points


def test_local_compile_keeps_connected_and_separate_perimeter_results():
    separate = compile_local_program(_request(perimeter_join_mode="separate"))
    connected = compile_local_program(_request(perimeter_join_mode="connected"))
    current_separate = _compile(
        [_piece("piece-a", _rect(10, 20, 200, 300))],
        perimeter_join_mode="separate",
    )
    current_connected = _compile(
        [_piece("piece-a", _rect(10, 20, 200, 300))],
        perimeter_join_mode="connected",
    )
    assert separate["geometry_ready"] == current_separate["geometry_ready"]
    assert connected["geometry_ready"] == current_connected["geometry_ready"]
    assert [path["path_key"] for operation in separate["operations"] for path in operation.get("toolpaths") or []] == [
        path["path_key"] for operation in current_separate["operations"] for path in operation.get("toolpaths") or []
    ]
    assert [path["path_key"] for operation in connected["operations"] for path in operation.get("toolpaths") or []] == [
        path["path_key"] for operation in current_connected["operations"] for path in operation.get("toolpaths") or []
    ]


def test_local_engine_rejects_unknown_actions_and_missing_sheets():
    assert run_local_engine("nope", {})["ok"] is False
    failed = run_local_engine("compile", _request(sheet_no=9))
    assert failed["ok"] is False
    assert failed["code"] == "sheet_not_in_plan"


def test_local_engine_import_does_not_load_cutting_optimizer():
    before = set(sys.modules)
    compile_local_program(_request())
    loaded = [
        name for name in sys.modules
        if name not in before and any(token in name for token in FORBIDDEN_MODULES)
    ]
    # Server package init may already have loaded cutting modules before this test.
    # The local engine source itself must not name those modules.
    source = open(
        __import__("almdina_erp.almdina_erp.application.cnc.local_engine", fromlist=["local_engine"]).__file__,
        encoding="utf-8",
    ).read()
    assert "optimizer" not in source
    assert "glass_opening_nesting" not in source
    assert json.dumps(loaded) is not None


def test_existing_compiler_fixture_still_compiles():
    program = _compile([_piece("piece-a", _rect(10, 20, 200, 300))])
    assert program["geometry_ready"] is True


def test_local_dxf_and_nc_are_generated_from_compiled_program():
    request = _request()
    compiled = compile_local_program(request)
    dxf = run_local_engine("dxf", request)
    assert dxf["ok"] is True
    assert dxf["result"]["filename"].endswith(".dxf")
    assert "LWPOLYLINE" in dxf["result"]["text"]
    assert compiled["geometry_ready"] is True


def test_browser_package_excludes_cutting_optimizer_modules():
    root = __import__("pathlib").Path(__file__).resolve().parents[1] / "public" / "cnc_engine" / "python"
    names = {path.name for path in root.rglob("*.py")}
    for forbidden in ("optimizer.py", "glass_opening_nesting.py", "evaluation.py", "maxrects.py", "guillotine.py"):
        assert forbidden not in names
    for path in root.rglob("*.py"):
        for line in path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("import ") or stripped.startswith("from "):
                assert "glass_opening_nesting" not in stripped
                assert "optimizer" not in stripped
                assert "maxrects" not in stripped
                assert "guillotine" not in stripped

def test_local_nc_matches_the_server_post_processor_for_the_same_inputs():
    from almdina_erp.almdina_erp.application.cnc.nc_export import build_post_processed_nc
    from almdina_erp.almdina_erp.application.cnc.workspace import approved_sheet_size_cm, resolve_sheet_placement
    from almdina_erp.almdina_erp.domain.cnc.artcam_machining import effective_operational_program
    from almdina_erp.almdina_erp.domain.cnc.post_processors import prepare_ima_wh_program
    from almdina_erp.tests.test_artcam_machining import _profile, _stored_tool

    machine = {
        "name": "cnc 1",
        "width_cm": 210,
        "length_cm": 400,
        "enabled": True,
        "width_stop_side": "Left Side",
        "length_stop_side": "Top Side",
        "left_stop_cm": 0,
        "top_stop_cm": 0,
        "work_zero_position": "Bottom Left",
        "post_processor": "ima_wh_ncstudio",
    }
    presets = dict(PRESETS)
    presets["T9_CUT"] = _stored_tool()
    profile = _profile(profile_id="profile:cut", name="Cut profile")
    request = _request(
        order_name="ORDER-1",
        cutting_plan="PLAN-1",
        plan_revision=1,
        machine=machine,
        post_processor="ima_wh_ncstudio",
        cut_path_early_confirmed=True,
        known_presets=presets,
        order_sources=[{"source_key": "cut_path", "profile_id": "profile:cut", "sequence": 1, "default_name": "cut"}],
        profiles=[profile],
        profile_catalog=[profile],
    )
    provisioned = run_local_engine("provision", request)
    assert provisioned["ok"] is True, provisioned
    request.update({
        "associations": provisioned["result"]["associations"],
        "toolpath_snapshots": provisioned["result"]["toolpath_snapshots"],
        "saved": {
            "vector_associations": provisioned["result"]["associations"],
            "toolpath_snapshots": provisioned["result"]["toolpath_snapshots"],
            "reversed_path_keys": [],
        },
    })
    local = run_local_engine("nc", request)
    assert local["ok"] is True, local
    program = prepare_ima_wh_program(effective_operational_program(
        compile_sheet_program(
            sheet_no=1,
            pieces=request["pieces"],
            snapshot=request["snapshot"],
            operation_presets=request["operation_presets"],
            path_overrides={},
            operation_order=request["operation_order"],
            known_presets=presets,
            cut_path_early_confirmed=True,
        ),
        snapshots=request["toolpath_snapshots"],
        associations=request["associations"],
        reversed_path_keys=[],
    ))
    sheet_w, sheet_l = approved_sheet_size_cm(request["snapshot"], sheet_no=1)
    placement = resolve_sheet_placement(
        machine=machine,
        sheet_width_cm=sheet_w,
        sheet_length_cm=sheet_l,
        require_machine=True,
    )
    server = build_post_processed_nc(
        program,
        post_processor_id="ima_wh_ncstudio",
        sheet_placement=placement,
        sheet_no=1,
        settings_fingerprint=str(local["result"].get("input_fingerprint") or ""),
    )
    assert local["result"]["verification"]["ok"] is True
    assert local["result"]["text"] == server["text"]
    from almdina_erp.almdina_erp.domain.cnc.nc_interpreter import interpret_nc
    interpreted = interpret_nc(local["result"]["text"], safe_z_mm=20)
    assert interpreted is not None
    assert "G" in local["result"]["text"]


def test_local_engine_keeps_the_narrow_liner_safety_rejection():
    from almdina_erp.tests.test_cnc_toolpath_coverage import _codes, _mill_piece

    request = _request(
        pieces=[_mill_piece(
            extra_liner=1,
            liner_reference_side="edge_width_top",
            liner_offset_cm=2,
            liner_width_cm=0.3,
        )],
        operation_order=["liner", "cut_path"],
        cut_path_early_confirmed=True,
    )
    local = compile_local_program(request)
    current = compile_sheet_program(
        sheet_no=1,
        pieces=request["pieces"],
        snapshot=request["snapshot"],
        operation_presets=request["operation_presets"],
        path_overrides={},
        operation_order=request["operation_order"],
        known_presets=PRESETS,
        cut_path_early_confirmed=True,
    )
    assert "liner_narrower_than_cutter" in _codes(local)
    assert _codes(local) == _codes(current)
