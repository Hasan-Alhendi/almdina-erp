"""wkhtmltopdf print text keeps Arabic joining and separates Latin runs."""

from __future__ import annotations

import re
import unittest
from html import unescape
from pathlib import Path

from jinja2 import Environment
from markupsafe import Markup

from almdina_erp.almdina_erp.infrastructure.printing.wkhtml_font_runs import masar_print_runs

ROOT = Path(__file__).resolve().parents[1]
HOOKS = ROOT / "hooks.py"
_TAGS = re.compile(r"<[^>]+>")


def _plain(value: object) -> str:
    return unescape(_TAGS.sub("", str(masar_print_runs(value))))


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

    def test_round_trip_keeps_text_marks_and_newlines(self) -> None:
        samples = [
            "ملاحظة Hello 123 باب ٤٥",
            "مُحَمَّد",
            "40×70",
            "26-00376",
            "1,250.50 USD",
            "أحمد & محمد",
            "ABC < 100",
            'قال "مرحبا" ثم \'OK\'',
            "سطر أول\nسطر ثاني",
            "  مسافة  داخلية  ",
        ]
        for sample in samples:
            self.assertEqual(_plain(sample), sample, sample)

    def test_user_markup_cannot_create_tags_or_handlers(self) -> None:
        payloads = [
            "<b>Hello</b> مرحبا",
            "<script>alert(1)</script>",
            '<img src=x onerror="alert(1)">',
            "javascript:alert(1)",
            Markup('<svg onload="alert(1)"></svg>'),
            "<iframe src='javascript:alert(1)'>",
        ]
        for payload in payloads:
            html = str(masar_print_runs(payload))
            lowered = html.lower()
            self.assertNotIn("<script", lowered)
            self.assertNotIn("<img", lowered)
            self.assertNotIn("<svg", lowered)
            self.assertNotIn("<iframe", lowered)
            self.assertNotRegex(lowered, r"<[^>]*\son(?:error|load)\s*=")
            tags = re.findall(r"</?[^>]+>", html)
            self.assertTrue(tags)
            self.assertTrue(all(tag == "<span class=\"masar-ar\">" or tag == "<span class=\"masar-en\">" or tag == "</span>" for tag in tags))
            self.assertEqual(_plain(payload), str(payload))

    def test_non_text_values_are_escaped_text(self) -> None:
        self.assertEqual(str(masar_print_runs(0)), '<span class="masar-en">0</span>')
        self.assertEqual(_plain(1250.5), "1250.5")

    def test_autoescape_keeps_only_the_filter_spans(self) -> None:
        env = Environment(autoescape=True)
        env.filters["masar_print_runs"] = masar_print_runs
        html = env.from_string("{{ value|masar_print_runs }}").render(value="<b>Hi</b> مرحبا")
        self.assertIn("<span", html)
        self.assertIn("&lt;b&gt;", html)
        self.assertNotIn("<b>", html)

    def test_filter_is_registered_for_print_formats_only(self) -> None:
        hooks = HOOKS.read_text(encoding="utf-8")
        self.assertIn(
            "almdina_erp.almdina_erp.infrastructure.printing.wkhtml_font_runs.masar_print_runs",
            hooks,
        )


if __name__ == "__main__":
    unittest.main()
