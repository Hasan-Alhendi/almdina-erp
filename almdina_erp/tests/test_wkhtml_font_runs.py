"""wkhtmltopdf print text keeps Arabic joining and separates Latin runs."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from almdina_erp.almdina_erp.infrastructure.printing.wkhtml_font_runs import masar_print_runs

ROOT = Path(__file__).resolve().parents[1]
HOOKS = ROOT / "hooks.py"


class WkhtmlFontRunTest(unittest.TestCase):
    def test_diacritics_and_arabic_digits_stay_in_one_arabic_run(self) -> None:
        html = str(masar_print_runs("مُحَمَّد مرحباً ١٢٣"))
        self.assertEqual(html.count("<span"), 1)
        self.assertIn('class="masar-ar"', html)
        self.assertNotIn(" dir=", html)
        self.assertIn("مُحَمَّد مرحباً ١٢٣", html)

    def test_mixed_sentence_keeps_run_order_and_latin_digits(self) -> None:
        html = str(masar_print_runs("طلب FONT-REVIEW 40×70 سم ٤٥٦"))
        self.assertEqual(
            re.findall(r'class="(masar-ar|masar-en)"', html),
            ["masar-ar", "masar-en", "masar-ar"],
        )
        self.assertLess(html.index("طلب"), html.index("FONT-REVIEW 40×70"))
        self.assertLess(html.index("FONT-REVIEW 40×70"), html.index("سم ٤٥٦"))
        self.assertIn('class="masar-en"', html)
        self.assertNotIn(" dir=", html)
        self.assertIn("FONT-REVIEW 40×70", html)

    def test_markup_is_escaped_inside_the_run(self) -> None:
        html = str(masar_print_runs('<b>Hello</b> مرحبا'))
        self.assertNotIn("<b>", html)
        self.assertIn("&lt;b&gt;", html)
        self.assertIn("مرحبا", html)

    def test_empty_values_produce_no_span(self) -> None:
        self.assertEqual(str(masar_print_runs(None)), "")
        self.assertEqual(str(masar_print_runs("")), "")

    def test_filter_is_registered_for_print_formats_only(self) -> None:
        hooks = HOOKS.read_text(encoding="utf-8")
        self.assertIn(
            "almdina_erp.almdina_erp.infrastructure.printing.wkhtml_font_runs.masar_print_runs",
            hooks,
        )


if __name__ == "__main__":
    unittest.main()
