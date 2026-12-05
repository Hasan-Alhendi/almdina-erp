from __future__ import annotations

import runpy
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "frontend_assets.py"
REGISTRY = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)
TEXT_BOARD_PLAN = "public/js/door_cutting_order/cutting_plan/door_cutting_order_text_board_plan_ux.js"
FAST_SAVE = "public/js/door_cutting_order/cutting_plan/door_cutting_order_fast_save_ux.js"
RETIRED_TEXT_BOARD_PLAN = "public/js/door_cutting_order_text_board_plan_ux.js"
RETIRED_FAST_SAVE = "public/js/door_cutting_order_fast_save_ux.js"
PLAN_UX = "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_ux.js"
PLAN_CONTROLS = "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_controls_ux.js"


def test_cutting_plan_helpers_have_one_feature_owner_without_load_order_change():
    for canonical in (TEXT_BOARD_PLAN, FAST_SAVE):
        assert (ROOT / canonical).exists()
    for retired in (RETIRED_TEXT_BOARD_PLAN, RETIRED_FAST_SAVE):
        assert not (ROOT / retired).exists()

    manifest = runpy.run_path(str(MANIFEST))
    bundle_sources = manifest["door_cutting_order_form_bundle_sources"]
    registry = REGISTRY.read_text(encoding="utf-8")

    assert bundle_sources.count(FAST_SAVE) == 1
    assert Path(TEXT_BOARD_PLAN).name in registry
    for retired in (RETIRED_TEXT_BOARD_PLAN, RETIRED_FAST_SAVE):
        assert retired not in bundle_sources

    assert registry.index(Path(TEXT_BOARD_PLAN).name) > registry.index(Path(PLAN_UX).name)
    assert registry.index(Path(PLAN_CONTROLS).name) > registry.index(Path(TEXT_BOARD_PLAN).name)
    assert Path(FAST_SAVE).name not in registry
