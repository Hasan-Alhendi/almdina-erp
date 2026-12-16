from __future__ import annotations

import re
import runpy
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "frontend_assets.py"
BUNDLE = ROOT / "public" / "js" / "door_cutting_order_form.bundle.js"
BOOTSTRAP = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_form_asset_bootstrap.js"
)


def _manifest() -> dict:
    return runpy.run_path(str(MANIFEST))


class DoorCuttingOrderFormBundleContractTest(unittest.TestCase):
    def test_list_metadata_keeps_only_the_awaited_form_bootstrap_in_js_payload(self) -> None:
        manifest = _manifest()
        critical = manifest["doctype_js"]["Door Cutting Order"]
        self.assertEqual(
            critical,
            [
                "public/js/door_cutting_order/core/door_cutting_order_document_context.js",
                "public/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
                "public/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
            ],
        )
        self.assertNotIn("door_cutting_order_form.bundle.js", manifest["app_include_js"])
        self.assertTrue(
            manifest["doctype_list_js"]["Door Cutting Order"].endswith(
                "door_cutting_order_list.js"
            )
        )

    def test_bundle_entry_exactly_mirrors_the_canonical_ordered_source_manifest(self) -> None:
        expected = _manifest()["door_cutting_order_form_bundle_sources"]
        imports = [
            f"public/js/{match}"
            for match in re.findall(
                r'^import "\./(.+)";$',
                BUNDLE.read_text(encoding="utf-8"),
                flags=re.MULTILINE,
            )
        ]
        self.assertEqual(imports, expected)
        self.assertEqual(len(imports), len(set(imports)))

    def test_only_pre_bundle_owners_register_first_visit_before_load_handlers(self) -> None:
        manifest = _manifest()
        for relative_path in manifest["door_cutting_order_form_bundle_sources"]:
            source = (ROOT / relative_path).read_text(encoding="utf-8")
            with self.subTest(relative_path=relative_path):
                self.assertIsNone(
                    re.search(r"^\s*before_load\s*\(", source, flags=re.MULTILINE)
                )
                self.assertIsNone(
                    re.search(r"^\s*setup\s*\(", source, flags=re.MULTILINE)
                )

    def test_bootstrap_awaits_a_content_hashed_bundle_without_time_cache_busting(self) -> None:
        source = BOOTSTRAP.read_text(encoding="utf-8")
        self.assertIn('const BUNDLE = "door_cutting_order_form.bundle.js";', source)
        self.assertIn("return load();", source)
        self.assertIn("assets.bundled_asset(BUNDLE)", source)
        self.assertIn("assets._executed", source)
        self.assertNotIn("Date.now", source)
        self.assertNotIn("setTimeout", source)
        self.assertNotIn("?v=", source)

    def test_getdoctype_js_source_contribution_is_reduced_by_more_than_ninety_percent(self) -> None:
        manifest = _manifest()
        critical_bytes = sum(
            (ROOT / path).stat().st_size
            for path in manifest["doctype_js"]["Door Cutting Order"]
        )
        bundled_source_bytes = sum(
            (ROOT / path).stat().st_size
            for path in manifest["door_cutting_order_form_bundle_sources"]
        )
        prior_source_bytes = critical_bytes + bundled_source_bytes
        self.assertLess(critical_bytes, prior_source_bytes * 0.1)


if __name__ == "__main__":
    unittest.main()
