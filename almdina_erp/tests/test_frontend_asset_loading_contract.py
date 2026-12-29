from __future__ import annotations

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FOUNDATION = ROOT / "public" / "js" / "frontend_foundation.js"
PAGE_ROOT = ROOT / "almdina_erp" / "page"
MODULAR_PAGES = (
    PAGE_ROOT / "factory_workforce" / "factory_workforce.js",
    PAGE_ROOT / "factory_permissions" / "factory_permissions.js",
    PAGE_ROOT / "factory_production_settings" / "factory_production_settings.js",
)


class FrontendAssetLoadingContractTest(unittest.TestCase):
    def test_lazy_scripts_are_compatible_with_pinned_frappe_extension_detection(self) -> None:
        # Frappe v16.17.5 assets.js extn() inspects the portion *after* '?'.
        # execute() adds a release cache token without changing the lookup path.
        # Manually suffixed lazy paths therefore fail before any script loads.
        registry = ROOT / "public/js/door_cutting_order/core/door_cutting_order_workspace_asset_registry.js"
        for entry in (*PAGE_ROOT.rglob("*.js"), registry):
            with self.subTest(entry=str(entry.relative_to(ROOT))):
                source = entry.read_text(encoding="utf-8")
                if entry in {
                    PAGE_ROOT / "board_editor" / "board_editor.js",
                    PAGE_ROOT / "cnc_sheet_settings" / "cnc_sheet_settings.js",
                    registry,
                }:
                    # Clean path to Frappe's extension detector, versioned URL to loader.
                    self.assertIn("const path = splitAt === -1 ? raw : raw.slice(0, splitAt)", source)
                    if entry == registry:
                        self.assertIn("frappe.assets.load_asset", source)
                        self.assertIn("window.frappe.require(path)", source)
                    else:
                        self.assertIn("if (splitAt === -1) return frappe.require(path)", source)
                        self.assertIn("frappe.assets.load_asset(path, url)", source)
                    self.assertNotIn("frappe.require(raw)", source)
                    continue
                self.assertFalse(
                    re.search(r'["\x27`]([^"\x27`\s]+\.js\?[^"\x27`\s]+)["\x27`]', entry.read_text()),
                    "Lazy script declarations must use Frappe's native release cache version.",
                )

    def test_foundation_owns_batched_asset_loading(self) -> None:
        source = FOUNDATION.read_text(encoding="utf-8")
        self.assertIn("function requireAssets(items)", source)
        self.assertIn("runtime.require(assets)", source)
        self.assertIn("pendingAssetGroups", source)

    def test_known_modular_pages_keep_a_single_batch_compatibility_path(self) -> None:
        for page in MODULAR_PAGES:
            with self.subTest(page=page.name):
                source = page.read_text(encoding="utf-8")
                self.assertIn('typeof frontend.requireAssets === "function"', source)
                self.assertIn("frontend.requireAssets(MODULES)", source)
                self.assertIn("Promise.resolve(frappe.require(MODULES))", source)
                self.assertNotIn('typeof frontend.requireAssets !== "function"', source)
                self.assertNotIn(".reduce(", source)

    def test_plan_and_cost_display_bundles_execute_once_before_first_visit(self) -> None:
        registry = (
            ROOT / "public/js/door_cutting_order/core/door_cutting_order_workspace_asset_registry.js"
        ).read_text(encoding="utf-8")
        plan = (ROOT / "public/js/door_cutting_order_plan_display.bundle.js").read_text(encoding="utf-8")
        cost = (ROOT / "public/js/door_cutting_order_cost_display.bundle.js").read_text(encoding="utf-8")
        adapter = (
            ROOT / "public/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js"
        ).read_text(encoding="utf-8")
        self.assertIn('bundle: "door_cutting_order_plan_display.bundle.js"', registry)
        self.assertIn('bundle: "door_cutting_order_cost_display.bundle.js"', registry)
        self.assertNotIn("artcam_machining_ux.js", plan)
        self.assertNotIn("artcam_machining_ux.js", cost)
        self.assertEqual(plan.count("door_cutting_order_plan_preview_edit_ux.js"), 1)
        self.assertTrue(plan.rstrip().endswith(
            'import "./door_cutting_order/cutting_plan/door_cutting_order_plan_preview_edit_ux.js";'
        ))
        self.assertIn("displayFeatures()", adapter)
        self.assertIn('code: "workspace_registry"', adapter)
        self.assertNotIn("operational_files", adapter.split("function warmupResources", 1)[-1].split("function scheduleResourceWarmup", 1)[0])

    def test_offline_dxf_download_uses_the_official_file_store(self) -> None:
        export = (
            ROOT / "public/js/door_cutting_order/cutting_plan/secure_dxf_export.js"
        ).read_text(encoding="utf-8")
        cache = (
            ROOT / "public/js/door_cutting_order/official_cache/door_cutting_order_cache.js"
        ).read_text(encoding="utf-8")
        offline = export.split("function exportOrderDxf", 1)[1].split("frappe.provide", 1)[0]
        self.assertIn("navigator.onLine === false", offline)
        self.assertLess(offline.index("serveStoredDxf"), offline.index("fetchValidatedPlan"))
        self.assertNotIn("prepareOneOfficialDxf", export)
        self.assertNotIn("produceOrderDxf", export)
        self.assertNotIn("__almdinaOfficialDxfPrep", export)
        self.assertIn('FILE_STORE = "official_dxf_files"', cache)
        self.assertIn("export_authorized !== true", cache)
        self.assertIn("storeExistingDxfFiles", cache)
        self.assertNotIn("get_validated_dxf_plan", cache)
        self.assertNotIn("normalize_dxf_for_autocad", cache)
        self.assertNotIn("download_uploaded_dxf", cache)
        self.assertNotIn("eval(", export)
        self.assertNotIn("buildDxf(", offline)

    def test_no_page_reintroduces_serial_frappe_asset_loading(self) -> None:
        for page in PAGE_ROOT.rglob("*.js"):
            source = page.read_text(encoding="utf-8")
            if "frappe.require(" not in source:
                continue
            with self.subTest(page=str(page.relative_to(ROOT))):
                self.assertNotIn(
                    ".reduce(",
                    source,
                    "Page assets must be loaded as one Frappe batch, never serially with reduce().",
                )


if __name__ == "__main__":
    unittest.main()
