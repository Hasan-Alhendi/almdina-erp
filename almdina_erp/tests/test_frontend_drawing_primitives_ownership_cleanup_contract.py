from __future__ import annotations

import runpy
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "frontend_assets.py"

GEOMETRY = "public/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js"
OUTPUT_CONTRACT = "public/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js"
RETIRED_GEOMETRY = "public/js/door_cutting_order_special_shape_geometry.js"
RETIRED_OUTPUT_CONTRACT = "public/js/door_cutting_order_shape_output_contract.js"
GLOBAL_GEOMETRY = "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js"
GLOBAL_OUTPUT_CONTRACT = "/assets/almdina_erp/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js"
RETIRED_GLOBAL_GEOMETRY = "/assets/almdina_erp/js/door_cutting_order_special_shape_geometry.js"
RETIRED_GLOBAL_OUTPUT_CONTRACT = "/assets/almdina_erp/js/door_cutting_order_shape_output_contract.js"
PERMISSION_CONTEXT = "public/js/permission_context.js"
PRINT_IDENTITY = "public/js/door_cutting_order/printing/door_cutting_order_print_identity.js"
INPUT_STABILITY = "/assets/almdina_erp/js/input_stability.js"
SECURE_DXF = "/assets/almdina_erp/js/door_cutting_order/cutting_plan/secure_dxf_export.js"
DRAWING_PLAN = "door_cutting_order_drawing_plan_ux.js"
REGISTRY = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)


def test_drawing_primitives_keep_existing_entry_contexts_and_load_order():
    assert (ROOT / GEOMETRY).exists()
    assert (ROOT / OUTPUT_CONTRACT).exists()
    assert not (ROOT / RETIRED_GEOMETRY).exists()
    assert not (ROOT / RETIRED_OUTPUT_CONTRACT).exists()

    manifest = runpy.run_path(str(MANIFEST))
    global_assets = manifest["app_include_js_sources"]
    form_assets = manifest["door_cutting_order_form_bundle_sources"]
    registry = REGISTRY.read_text(encoding="utf-8")

    assert global_assets.count(GLOBAL_GEOMETRY) == 1
    assert global_assets.count(GLOBAL_OUTPUT_CONTRACT) == 1
    assert RETIRED_GLOBAL_GEOMETRY not in global_assets
    assert RETIRED_GLOBAL_OUTPUT_CONTRACT not in global_assets
    assert global_assets.index(GLOBAL_GEOMETRY) == global_assets.index(INPUT_STABILITY) + 1
    assert global_assets.index(GLOBAL_OUTPUT_CONTRACT) == global_assets.index(GLOBAL_GEOMETRY) + 1
    assert SECURE_DXF not in global_assets

    assert GEOMETRY not in form_assets
    assert OUTPUT_CONTRACT not in form_assets
    assert RETIRED_GEOMETRY not in form_assets
    assert RETIRED_OUTPUT_CONTRACT not in form_assets
    assert form_assets.index(PERMISSION_CONTEXT) < form_assets.index(PRINT_IDENTITY)
    assert registry.index(DRAWING_PLAN) < registry.index(Path(SECURE_DXF).name)
