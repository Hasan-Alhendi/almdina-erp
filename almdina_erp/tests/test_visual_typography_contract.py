"""Screen drawing text reads the central UI family.

Print documents use the masar-print stack. Noto Naskh geometry outlines stay separate.
"""

from __future__ import annotations

import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
BOARD_RENDERER = PUBLIC / "js" / "board_editor" / "canvas_renderer.js"
BOARD_CSS = PUBLIC / "css" / "board_editor.css"
PLAN_RENDERER = (
    PUBLIC / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_cutting_plan_renderer.js"
)
PLAN_STYLES = (
    PUBLIC / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_content_styles.js"
)
SHAPE_CANVAS = PUBLIC / "js" / "special_shape_documentation" / "presentation" / "canvas_renderer.js"
SHAPE_PRINT = PUBLIC / "js" / "door_cutting_order" / "printing" / "door_cutting_order_shape_print.js"
FINANCIAL_PRINT = (
    PUBLIC / "js" / "door_cutting_order" / "costing" / "door_cutting_order_financial_documents_ux.js"
)
NOTO = ROOT / "almdina_erp" / "domain" / "cutting" / "board_editor_text.py"
UI_TOKEN = "var(--alm-font-family-ui)"


class VisualTypographyContractTest(unittest.TestCase):
    def test_board_svg_text_uses_the_central_family(self) -> None:
        renderer = BOARD_RENDERER.read_text(encoding="utf-8")
        css = BOARD_CSS.read_text(encoding="utf-8")
        self.assertNotIn("Tahoma", renderer)
        self.assertNotIn("Arial", renderer)
        self.assertIn(".abe-page .abe-svg text", css)
        self.assertIn(f"font-family: {UI_TOKEN};", css)

    def test_cutting_plan_screen_uses_the_token_and_print_keeps_its_face(self) -> None:
        renderer = PLAN_RENDERER.read_text(encoding="utf-8")
        styles = PLAN_STYLES.read_text(encoding="utf-8")
        self.assertIn(f"font-family:{UI_TOKEN};color:#111", renderer)
        self.assertIn(f"font-family:{UI_TOKEN};", styles)
        self.assertIn("printFontStack()", renderer)
        self.assertNotIn("font-family: Tahoma", renderer)
        self.assertNotIn("font-family:Tahoma", renderer)
        self.assertIn('fonts.load(job[0],job[1])', renderer)
        self.assertIn("JSON.stringify(String.fromCodePoint(0x0639))", renderer)
        self.assertIn('fonts.check(\'700 12px "IBM Plex Sans Arabic"\',${arabicSample})', renderer)
        self.assertIn('fonts.check("400 12px Inter","A")', renderer)

    def test_canvas_font_matches_measurement_and_waits_once(self) -> None:
        source = SHAPE_CANVAS.read_text(encoding="utf-8")
        self.assertIn('getPropertyValue("--alm-font-family-ui")', source)
        self.assertNotIn("context.font = \"600", source)
        self.assertIn("const labelFont = canvasFont(600, 13);", source)
        label_at = source.index("const labelFont = canvasFont(600, 13);")
        measure_at = source.index("context.measureText(label)", label_at)
        fill_at = source.index("context.fillText(label", measure_at)
        self.assertLess(label_at, measure_at)
        self.assertLess(measure_at, fill_at)
        self.assertIn("context.font = labelFont;", source[label_at:measure_at])
        self.assertIn("if (!canvas.isConnected || !document) return;", source)
        self.assertIn("if (visualFontRefreshArmed) return;", source)
        self.assertNotIn("document.fonts.ready", source)

    def test_geometry_and_print_faces_stay_specialized(self) -> None:
        noto = NOTO.read_text(encoding="utf-8")
        self.assertIn("NotoNaskhArabic-wght.ttf", noto)
        self.assertIn('FONT_ID = "noto-naskh-arabic"', noto)
        self.assertIn("write_text_outline_dxf", noto)
        self.assertNotIn("IBM Plex", noto)
        shape_print = SHAPE_PRINT.read_text(encoding="utf-8")
        self.assertIn("const PRINT_SVG_FONT_FAMILY = \"Inter, 'IBM Plex Sans Arabic', Tahoma, 'Segoe UI', Arial, sans-serif\";", shape_print)
        self.assertEqual(shape_print.count('font-family="${PRINT_SVG_FONT_FAMILY}"'), 3)
        self.assertNotIn('font-family="Tahoma', shape_print)
        financial = FINANCIAL_PRINT.read_text(encoding="utf-8")
        self.assertIn("font-family:${theme.fontStack}", financial)
        self.assertIn("${theme.fontCss()}", financial)
        self.assertIn("whenDocumentFontsReady", financial)
        self.assertNotIn("font-family:Tahoma", financial)


if __name__ == "__main__":
    unittest.main()
