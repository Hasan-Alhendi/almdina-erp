"""Split print-format text into script runs for wkhtmltopdf.

wkhtmltopdf draws an element with the first loaded family that contains its
glyphs and ignores ``unicode-range``. IBM Plex Sans Arabic also contains
Latin, so the approved stack cannot yield Inter for English and IBM Plex for
Arabic in the same element. Chromium already does that fallback, so this
splitter is only for the Print Format HTML those templates send to wkhtmltopdf.
The spans set font-family only. wkhtmltopdf reorders a mixed line when each span also sets dir.
"""

from __future__ import annotations

import unicodedata

from markupsafe import Markup, escape

_ARABIC_RANGES = (
    (0x0600, 0x06FF),
    (0x0750, 0x077F),
    (0x08A0, 0x08FF),
    (0xFB50, 0xFDFF),
    (0xFE70, 0xFEFF),
)


def masar_print_runs(value: object) -> Markup:
    """Return escaped text with one span per Arabic or Latin run."""
    if value is None:
        return Markup("")
    text = str(value)
    if not text:
        return Markup("")
    kinds = [_script(character) for character in text]
    for index, character in enumerate(text):
        if kinds[index] is None and index and unicodedata.combining(character):
            kinds[index] = kinds[index - 1]
    resolved = list(kinds)
    for index, kind in enumerate(resolved):
        if kind is None and index and resolved[index - 1]:
            resolved[index] = resolved[index - 1]
    for index in range(len(resolved) - 2, -1, -1):
        if resolved[index] is None and resolved[index + 1]:
            resolved[index] = resolved[index + 1]
    for index, kind in enumerate(resolved):
        if kind is None:
            resolved[index] = "en"
    parts: list[str] = []
    start = 0
    for index in range(1, len(text) + 1):
        if index == len(text) or resolved[index] != resolved[start]:
            css_class = "masar-ar" if resolved[start] == "ar" else "masar-en"
            parts.append(f'<span class="{css_class}">{escape(text[start:index])}</span>')
            start = index
    return Markup("".join(parts))


def _script(character: str) -> str | None:
    if unicodedata.combining(character):
        return None
    code = ord(character)
    if any(start <= code <= end for start, end in _ARABIC_RANGES):
        return "ar"
    if character.isascii() and (character.isalnum() or character == "%"):
        return "en"
    if 0x00C0 <= code <= 0x024F or 0x1E00 <= code <= 0x1EFF:
        return "en"
    return None
