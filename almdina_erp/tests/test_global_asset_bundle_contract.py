from __future__ import annotations

import re
import runpy
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "frontend_assets.py"
JS_BUNDLE = ROOT / "public" / "js" / "almdina_global.bundle.js"
CSS_BUNDLE = ROOT / "public" / "css" / "almdina_global.bundle.css"
FORM_BUNDLE = "door_cutting_order_form.bundle.js"


def _manifest() -> dict:
    return runpy.run_path(str(MANIFEST))


def _source_name(url: str, marker: str) -> str:
    return url.split("?", 1)[0].split(marker, 1)[1]


class GlobalAssetBundleContractTest(unittest.TestCase):
    def test_desk_hooks_are_two_logical_bundles_without_the_form_bundle(self) -> None:
        manifest = _manifest()
        self.assertEqual(manifest["app_include_js"], ["almdina_global.bundle.js"])
        self.assertEqual(manifest["app_include_css"], ["almdina_global.bundle.css"])
        self.assertNotIn(FORM_BUNDLE, manifest["app_include_js"])
        self.assertNotIn(FORM_BUNDLE, manifest["app_include_js_sources"])
        joined = "\n".join(
            [
                *manifest["app_include_js"],
                *manifest["app_include_css"],
                *manifest["app_include_js_sources"],
                *manifest["app_include_css_sources"],
            ]
        )
        self.assertNotIn("Date.now", joined)
        self.assertNotIn("?t=", joined)

    def test_javascript_bundle_preserves_source_order_without_duplicates(self) -> None:
        manifest = _manifest()
        expected = [
            _source_name(url, "/js/") for url in manifest["app_include_js_sources"]
        ]
        imports = re.findall(
            r'^import "\./(.+)";$',
            JS_BUNDLE.read_text(encoding="utf-8"),
            flags=re.MULTILINE,
        )
        self.assertEqual(imports, expected)
        self.assertEqual(len(imports), len(set(imports)))
        for name in imports:
            self.assertTrue((ROOT / "public" / "js" / name).is_file(), name)

    def test_css_bundle_preserves_cascade_order_and_blocks_rtlcss(self) -> None:
        manifest = _manifest()
        expected = [
            _source_name(url, "/css/") for url in manifest["app_include_css_sources"]
        ]
        source = CSS_BUNDLE.read_text(encoding="utf-8")
        imports = re.findall(
            r'^@import "\.\./almdina_erp/almdina_erp/public/css/(.+)";$',
            source,
            flags=re.MULTILINE,
        )
        self.assertEqual(imports, expected)
        self.assertEqual(len(imports), len(set(imports)))
        self.assertIn("/* rtl:begin:ignore */", source)
        self.assertLess(source.index("/* rtl:begin:ignore */"), source.index(imports[0]))
        self.assertGreater(source.index("/* rtl:end:ignore */"), source.index(imports[-1]))
        for name in imports:
            file_path = ROOT / "public" / "css" / name
            self.assertTrue(file_path.is_file(), name)
            # Inline data URIs stay with the rule. Frappe's ignore-assets plugin
            # also preserves absolute /assets/ URLs; allow only the approved
            # branding and typography references, verifying the files exist.
            # Relative file URLs still cannot be resolved safely from this bundle.
            css = file_path.read_text(encoding="utf-8")
            if name == "almdina_typography.css":
                font_urls = re.findall(
                    r'url\("(/assets/almdina_erp/fonts/[^"]+)"\)',
                    css,
                )
                self.assertTrue(font_urls, "typography CSS must point at local fonts")
                for asset_url in font_urls:
                    relative = asset_url.removeprefix("/assets/almdina_erp/")
                    self.assertTrue((ROOT / "public" / relative).is_file(), asset_url)
                    self.assertTrue(asset_url.endswith(".woff2"), asset_url)
                    css = css.replace(f'url("{asset_url}")', "")
            if name == "almdina_desk_sidebar.css":
                for filename in (
                    "MASAR-icon-dark.svg",
                    "MASAR-09-symbol-reverse-transparent.svg",
                    "MASAR-02-stacked-no-tagline-reverse-transparent.svg",
                ):
                    asset = ROOT / "public" / "images" / "masar" / filename
                    self.assertTrue(asset.is_file(), filename)
                    css = css.replace(f'url("/assets/almdina_erp/images/masar/{filename}")', "")
            css = re.sub(
                r"""url\(\s*(?:"data:|'data:|data:)""",
                "",
                css.lower(),
            )
            self.assertNotIn("url(", css, name)

    def test_form_bundle_sources_are_not_copied_into_the_global_bundle(self) -> None:
        manifest = _manifest()
        global_names = {
            _source_name(url, "/js/") for url in manifest["app_include_js_sources"]
        }
        form_names = {
            path.removeprefix("public/js/")
            for path in manifest["door_cutting_order_form_bundle_sources"]
        }
        self.assertEqual(
            global_names & form_names,
            {"permission_context.js", "input_stability.js"},
        )


if __name__ == "__main__":
    unittest.main()
