"""Print documents share one TTF face list and do not lead with a legacy family."""

from __future__ import annotations

import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = ROOT / "public" / "fonts" / "masar-print" / "manifest.json"
THEME = ROOT / "public" / "js" / "door_cutting_order" / "printing" / "door_cutting_order_document_print_theme.js"
PRESENTER = ROOT / "public" / "js" / "door_cutting_order" / "printing" / "door_cutting_order_document_print_presenter.js"
SHAPE = ROOT / "public" / "js" / "door_cutting_order" / "printing" / "door_cutting_order_shape_print.js"
PLAN = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_cutting_plan_renderer.js"
FINANCIAL = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_financial_documents_ux.js"
PRINT_DOCUMENT = ROOT / "almdina_erp" / "infrastructure" / "printing" / "measurements_print_document.py"
FORMATS = ROOT / "almdina_erp" / "print_format"
NOTO = ROOT / "almdina_erp" / "domain" / "cutting" / "board_editor_text.py"
LOADS = (
    '["400 12px Inter", "A"]',
    '["700 12px Inter", "A"]',
    """['400 12px "IBM Plex Sans Arabic"', "ع"]""",
    """['600 12px "IBM Plex Sans Arabic"', "ع"]""",
    """['700 12px "IBM Plex Sans Arabic"', "ع"]""",
)


class PrintTypographyContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        cls.theme = THEME.read_text(encoding="utf-8")
        cls.plan = PLAN.read_text(encoding="utf-8")

    def test_manifest_faces_exist_once_and_match_every_print_path(self) -> None:
        faces = self.manifest["faces"]
        self.assertEqual(
            [tuple(item.values()) for item in faces],
            [
                ("IBM Plex Sans Arabic", "IBMPlexSansArabic-Regular.ttf", "400"),
                ("IBM Plex Sans Arabic", "IBMPlexSansArabic-SemiBold.ttf", "600"),
                ("IBM Plex Sans Arabic", "IBMPlexSansArabic-Bold.ttf", "700"),
                ("Inter", "Inter-Variable.ttf", "100 900"),
            ],
        )
        stack = self.manifest["familyStack"]
        svg = self.manifest["svgFamily"]
        self.assertTrue(stack.startswith('Inter, "IBM Plex Sans Arabic"'))
        self.assertIn(stack, self.theme)
        self.assertIn(svg, self.theme)
        self.assertIn(svg, SHAPE.read_text(encoding="utf-8"))
        python = PRINT_DOCUMENT.read_text(encoding="utf-8")
        self.assertIn('manifest.json', python)
        self.assertIn("PRINT_FONT_STACK", python)
        self.assertIn("PRINT_SVG_FONT_FAMILY", python)
        self.assertNotIn("font-family=\"Tahoma", python)
        for face in faces:
            filename = face["file"]
            self.assertEqual(self.theme.count(filename), 1)
            self.assertTrue((MANIFEST_PATH.parent / filename).is_file())
            for path in FORMATS.glob("*/*.json"):
                html = json.loads(path.read_text(encoding="utf-8"))["html"]
                self.assertEqual(html.count(filename), 1, path.name)
                self.assertIn(stack, html)
                self.assertIn("{{ frappe.utils.get_url() }}/assets/almdina_erp/fonts/masar-print/" + filename, html)
                self.assertNotIn("get_url() ) | masar_print_runs", html)
                self.assertIn(".masar-ar{font-family:\"IBM Plex Sans Arabic\"", html)
                self.assertIn(".masar-en{font-family:Inter", html)
                self.assertIn("| masar_print_runs }}", html)
                self.assertNotRegex(html, r"font-family:\s*(?:Tahoma|Arial)\b")
                if path.parent.name != "door_cutting_measurements":
                    self.assertIn('json.loads(piece.extra_double_reference_sides or "[]")', html)
                    self.assertNotIn("frappe.parse_json", html)
        chromium_sources = (
            PRINT_DOCUMENT.read_text(encoding="utf-8"),
            self.theme,
            self.plan,
        )
        for source in chromium_sources:
            self.assertNotIn("masar_print_runs", source)

    def test_print_waits_for_arabic_and_latin_faces(self) -> None:
        for spec in LOADS:
            self.assertIn(spec, self.theme)
        self.assertIn("whenDocumentFontsReady(win.document)", PRESENTER.read_text(encoding="utf-8"))
        self.assertIn("whenDocumentFontsReady", FINANCIAL.read_text(encoding="utf-8"))
        self.assertIn("if (needsSemibold) jobs.push(['600 12px \"IBM Plex Sans Arabic\"', \"ع\"])", self.theme)
        self.assertIn("setTimeout(() => resolve(facesReady()), 8000)", self.theme)
        self.assertIn("JSON.stringify(String.fromCodePoint(0x0639))", self.plan)
        self.assertIn('fonts.check(\'700 12px "IBM Plex Sans Arabic"\',${arabicSample})', self.plan)
        self.assertIn('fonts.check("400 12px Inter","A")', self.plan)
        self.assertNotIn('600 12px "IBM Plex Sans Arabic"', self.plan)
        self.assertIn("dco-print-font-failure", self.plan)
        self.assertIn(
            "Could not prepare the cutting plan for printing. Reload the page and try again.",
            self.plan,
        )
        self.assertNotIn("resolve(false)", self.plan)
        self.assertNotIn("setTimeout(resolve,1500)", self.plan)
        self.assertNotIn("document.fonts.ready", self.plan)

    def test_screen_token_and_geometry_engine_stay_untouched(self) -> None:
        self.assertIn("font-family:var(--alm-font-family-ui);color:#111", self.plan)
        noto = NOTO.read_text(encoding="utf-8")
        self.assertIn("NotoNaskhArabic-wght.ttf", noto)
        self.assertNotIn("IBM Plex", noto)
        self.assertNotIn("masar-print", noto)


if __name__ == "__main__":
    unittest.main()
