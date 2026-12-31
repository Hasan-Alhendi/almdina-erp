"""Typography foundation and global UI activation.

Family tokens and Arabic faces stay in one file. Desk and auth pages
point Frappe's --font-stack at that stack. Print faces stay on TTF.
"""

from __future__ import annotations

import hashlib
import re
import unittest
from pathlib import Path

from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
TYPOGRAPHY = PUBLIC / "css" / "almdina_typography.css"
DESK_THEME = PUBLIC / "css" / "almdina_desk_theme.css"
TOKENS = PUBLIC / "css" / "almdina_design_tokens.css"
BUNDLE = PUBLIC / "css" / "almdina_global.bundle.css"
AUTH_BUNDLE = PUBLIC / "css" / "masar_auth.bundle.css"
MANIFEST = ROOT / "frontend_assets.py"
FONT_DIR = PUBLIC / "fonts" / "ui" / "ibm-plex-sans-arabic"
PRINT_DIR = PUBLIC / "fonts" / "masar-print"
PRINT_THEME = (
    PUBLIC
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_document_print_theme.js"
)
PRINT_DOCUMENT = (
    ROOT
    / "almdina_erp"
    / "infrastructure"
    / "printing"
    / "measurements_print_document.py"
)

FACES = (
    {
        "file": "IBMPlexSansArabic-Regular.woff2",
        "weight": 400,
        "sha256": "a5d20315e6743aacc5fd431b12e0c35e7c852ea566fff6a66df07b5199dd458e",
    },
    {
        "file": "IBMPlexSansArabic-Medium.woff2",
        "weight": 500,
        "sha256": "e087491ff3e3b452e08e6057a413ee6a46b2e00fc4bd0a10f83298a8b70fc218",
    },
    {
        "file": "IBMPlexSansArabic-SemiBold.woff2",
        "weight": 600,
        "sha256": "c62d9e5da98df0b801d38d83fcf774e0991800807ba330c3fe4977298b37772a",
    },
    {
        "file": "IBMPlexSansArabic-Bold.woff2",
        "weight": 700,
        "sha256": "5631094dd9c38eced58615e428ad0a82c084e0527b58cc4b2852e9c8cbe35c23",
    },
)

CDN_HOSTS = (
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "fonts.google.com",
    "use.typekit.net",
    "cdn.jsdelivr.net",
    "fontsource.org",
    "fontshare.com",
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    digest.update(path.read_bytes())
    return digest.hexdigest()


def _without_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


class TypographyFoundationContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.css = TYPOGRAPHY.read_text(encoding="utf-8")
        self.active_css = _without_comments(self.css)

    def test_shipped_faces_are_static_woff2_with_pinned_bytes(self) -> None:
        self.assertTrue((FONT_DIR / "OFL.txt").is_file())
        license_text = (FONT_DIR / "OFL.txt").read_text(encoding="utf-8")
        self.assertIn("SIL OPEN FONT LICENSE", license_text)
        self.assertIn("Reserved Font Name", license_text)
        source = (FONT_DIR / "SOURCE.md").read_text(encoding="utf-8")
        self.assertIn("1179807583d55291a13604e30b6affd988d08bb4", source)
        self.assertIn("Version 1.101", source)
        self.assertIn("800", source)

        for face in FACES:
            path = FONT_DIR / face["file"]
            self.assertTrue(path.is_file(), face["file"])
            self.assertEqual(path.read_bytes()[:4], b"wOF2", face["file"])
            self.assertEqual(_sha256(path), face["sha256"], face["file"])
            font = TTFont(str(path))
            try:
                self.assertEqual(font.flavor, "woff2", face["file"])
                self.assertNotIn("fvar", font, face["file"])
                self.assertEqual(font["OS/2"].usWeightClass, face["weight"], face["file"])
                self.assertEqual(font["post"].italicAngle, 0, face["file"])
                version = ""
                for record in font["name"].names:
                    if record.nameID == 5:
                        version = record.toUnicode()
                        break
                self.assertIn("1.101", version, face["file"])
                cmap = font.getBestCmap() or {}
                for codepoint in (0x0627, 0x0644, 0x064E, 0x0660, 0x0041, 0x0030, 0x060C):
                    self.assertIn(codepoint, cmap, hex(codepoint))
            finally:
                font.close()

        shipped_weights = {face["weight"] for face in FACES}
        self.assertEqual(shipped_weights, {400, 500, 600, 700})
        self.assertFalse(list(FONT_DIR.glob("*ExtraBold*")))
        self.assertFalse(list(FONT_DIR.glob("*Black*")))
        self.assertFalse(list(FONT_DIR.glob("*.ttf")))
        self.assertFalse(list(FONT_DIR.glob("*Inter*")))

    def test_css_declares_only_real_local_faces(self) -> None:
        blocks = re.findall(r"@font-face\s*\{([^}]+)\}", self.active_css)
        self.assertEqual(len(blocks), 4)
        declared = []
        for block in blocks:
            self.assertIn('font-family: "IBM Plex Sans Arabic";', block)
            self.assertIn("font-style: normal;", block)
            self.assertIn("font-display: swap;", block)
            self.assertNotIn("unicode-range", block)
            self.assertNotIn("italic", block)
            weight = int(re.search(r"font-weight:\s*(\d+);", block).group(1))
            url = re.search(r'url\("([^"]+)"\)\s*format\("woff2"\)', block).group(1)
            self.assertTrue(url.startswith("/assets/almdina_erp/fonts/ui/ibm-plex-sans-arabic/"))
            relative = url.removeprefix("/assets/almdina_erp/")
            self.assertTrue((PUBLIC / relative).is_file(), url)
            declared.append((weight, Path(url).name))
        self.assertEqual(
            declared,
            [(face["weight"], face["file"]) for face in FACES],
        )
        self.assertNotIn("font-weight: 800", self.active_css)
        self.assertNotIn("font-weight: 900", self.active_css)
        self.assertNotIn("font-weight: 100 900", self.active_css)
        self.assertNotRegex(self.active_css, r"@font-face[\s\S]*font-family:\s*['\"]?Inter")

    def test_family_tokens_exist_and_are_not_applied(self) -> None:
        for token in (
            "--alm-font-family-arabic:",
            "--alm-font-family-latin:",
            "--alm-font-family-ui:",
            "--alm-font-family-mono:",
        ):
            self.assertIn(token, self.active_css, token)
        ui_stack = re.search(r"--alm-font-family-ui:\s*([^;]+);", self.active_css).group(1)
        self.assertLess(ui_stack.index('"InterVariable"'), ui_stack.index('"Inter"'))
        self.assertLess(ui_stack.index('"Inter"'), ui_stack.index('"IBM Plex Sans Arabic"'))
        self.assertIn('"InterVariable", "Inter", "IBM Plex Sans Arabic"', ui_stack)
        applied = re.sub(r"@font-face\s*\{[^}]+\}", "", self.active_css)
        self.assertNotIn("font-family:", applied)
        self.assertNotRegex(self.active_css, r"--font-stack\s*:")
        self.assertNotRegex(applied, r"(^|\})\s*(html|body)\b")
        self.assertNotIn("FontAwesome", self.css)
        self.assertNotIn("preload", self.css.lower())
        for host in CDN_HOSTS:
            self.assertNotIn(host, self.css)

    def test_desk_and_auth_share_one_font_stack_bridge(self) -> None:
        manifest = MANIFEST.read_text(encoding="utf-8")
        bundle = BUNDLE.read_text(encoding="utf-8")
        tokens = '"/assets/almdina_erp/css/almdina_design_tokens.css'
        typography = '"/assets/almdina_erp/css/almdina_typography.css'
        components = '"/assets/almdina_erp/css/almdina_components.css'
        self.assertLess(manifest.index(tokens), manifest.index(typography))
        self.assertLess(manifest.index(typography), manifest.index(components))
        self.assertIn(
            '@import "../almdina_erp/almdina_erp/public/css/almdina_typography.css";',
            bundle,
        )
        self.assertNotIn("ibm-plex-sans-arabic", manifest.replace("almdina_typography.css?v=1", ""))

        bridge = "--font-stack: var(--alm-font-family-ui);"
        desk = DESK_THEME.read_text(encoding="utf-8")
        auth = AUTH_BUNDLE.read_text(encoding="utf-8")
        self.assertEqual(desk.count(bridge), 1)
        self.assertEqual(auth.count(bridge), 1)
        self.assertIn('html:root {\n    --font-stack: var(--alm-font-family-ui);\n    font-synthesis: style;\n}', desk)
        self.assertIn('html:root {\n    --font-stack: var(--alm-font-family-ui);\n    font-synthesis: style;\n}', auth)
        self.assertIn(
            '@import "../almdina_erp/almdina_erp/public/css/almdina_typography.css";',
            auth,
        )
        self.assertNotIn("@font-face", _without_comments(auth))
        self.assertNotIn("woff2", _without_comments(auth))
        desk_rules = _without_comments(desk)
        auth_rules = _without_comments(auth)
        self.assertNotRegex(desk_rules, r"\*\s*\{[^}]*font-family")
        self.assertNotRegex(auth_rules, r"\*\s*\{[^}]*font-family")
        self.assertNotIn("font-family:", desk_rules)
        self.assertNotIn("!important", desk_rules[desk_rules.index("html:root"):desk_rules.index("html:root") + 160])
        for host in CDN_HOSTS:
            self.assertNotIn(host, desk)
            self.assertNotIn(host, auth)
        self.assertNotIn("FontAwesome", desk)
        self.assertNotIn("--alm-font-family-ui: var(--font-stack)", desk)
        self.assertNotIn("--alm-font-family-ui: var(--font-stack)", auth)

    def test_print_fonts_and_weight_scale_stay_untouched(self) -> None:
        for filename in (
            "IBMPlexSansArabic-Regular.ttf",
            "IBMPlexSansArabic-SemiBold.ttf",
            "IBMPlexSansArabic-Bold.ttf",
            "Inter-Variable.ttf",
            "OFL-IBMPlexSansArabic.txt",
            "OFL-Inter.txt",
        ):
            self.assertTrue((PRINT_DIR / filename).is_file(), filename)
        theme = PRINT_THEME.read_text(encoding="utf-8")
        document = PRINT_DOCUMENT.read_text(encoding="utf-8")
        self.assertIn('"manifest.json"', document)
        manifest = (PRINT_DIR / "manifest.json").read_text(encoding="utf-8")
        for filename in (
            "IBMPlexSansArabic-Regular.ttf",
            "IBMPlexSansArabic-SemiBold.ttf",
            "IBMPlexSansArabic-Bold.ttf",
            "Inter-Variable.ttf",
        ):
            self.assertIn(filename, theme, filename)
            self.assertIn(filename, manifest, filename)
        self.assertNotIn(".woff2", theme)
        self.assertNotIn("ibm-plex-sans-arabic", theme)
        self.assertNotIn(".woff2", document)
        tokens = TOKENS.read_text(encoding="utf-8")
        self.assertIn("--alm-font-weight-heavy: 800;", tokens)
        self.assertNotIn("--font-stack", tokens)
        self.assertNotIn("font-family:", _without_comments(tokens))


if __name__ == "__main__":
    unittest.main()
