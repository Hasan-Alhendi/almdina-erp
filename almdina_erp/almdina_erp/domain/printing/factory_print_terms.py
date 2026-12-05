"""Allowlisted HTML for factory terms printed on customer documents."""

from __future__ import annotations

import re
from html import escape
from html.parser import HTMLParser

PRINT_TERMS_MAX_LENGTH = 20000
_ALLOWED_TAGS = frozenset({"p", "br", "strong", "b", "em", "i", "ol", "ul", "li"})
_DROPPED_TAGS = frozenset(
    {
        "script",
        "style",
        "iframe",
        "object",
        "embed",
        "svg",
        "math",
        "link",
        "meta",
        "textarea",
        "noscript",
    }
)
_ALIGNMENTS = frozenset({"left", "right", "center", "justify", "start", "end"})
_ALIGNMENT_CLASS = {
    "ql-align-left": "left",
    "ql-align-right": "right",
    "ql-align-center": "center",
    "ql-align-justify": "justify",
}
_TEXT_ALIGN = re.compile(
    r"^\s*text-align\s*:\s*(left|right|center|justify|start|end)\s*;?\s*$",
    re.IGNORECASE,
)
_TAG_PATTERN = re.compile(r"<[^>]+>")
_SPACE_PATTERN = re.compile(r"\s+")


class _TermsHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.stack: list[str] = []
        self.dropping = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._start(tag, attrs, self_closing=False)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._start(tag, attrs, self_closing=True)

    def handle_endtag(self, tag: str) -> None:
        name = str(tag or "").lower()
        if self.dropping:
            if name == self.dropping:
                self.dropping = ""
            return
        if name not in _ALLOWED_TAGS or name == "br" or name not in self.stack:
            return
        while self.stack:
            opened = self.stack.pop()
            self.parts.append(f"</{opened}>")
            if opened == name:
                break

    def handle_data(self, data: str) -> None:
        if self.dropping or not data:
            return
        self.parts.append(escape(data, quote=True))

    def handle_comment(self, data: str) -> None:
        return

    def handle_decl(self, decl: str) -> None:
        return

    def handle_pi(self, data: str) -> None:
        return

    def _start(self, tag: str, attrs: list[tuple[str, str | None]], *, self_closing: bool) -> None:
        name = str(tag or "").lower()
        if self.dropping:
            return
        if name in _DROPPED_TAGS:
            if not self_closing:
                self.dropping = name
            return
        if name not in _ALLOWED_TAGS:
            return
        if name == "br":
            self.parts.append("<br>")
            return
        rendered = _safe_attributes(attrs)
        self.parts.append(f"<{name}{rendered}>")
        if not self_closing:
            self.stack.append(name)


def _alignment(value: str | None) -> str:
    match = _TEXT_ALIGN.match(str(value or ""))
    if not match:
        return ""
    alignment = match.group(1).lower()
    return alignment if alignment in _ALIGNMENTS else ""


def _class_alignment(value: str | None) -> str:
    for token in str(value or "").split():
        alignment = _ALIGNMENT_CLASS.get(token.strip().lower())
        if alignment:
            return alignment
    return ""


def _safe_attributes(attrs: list[tuple[str, str | None]]) -> str:
    direction = ""
    alignment = ""
    class_alignment = ""
    for raw_name, raw_value in attrs:
        name = str(raw_name or "").lower()
        value = str(raw_value or "").strip()
        if name == "dir" and value.lower() in {"rtl", "ltr"}:
            direction = value.lower()
        elif name == "style":
            alignment = _alignment(value) or alignment
        elif name == "class":
            class_alignment = _class_alignment(value) or class_alignment
    alignment = alignment or class_alignment
    rendered = ""
    if direction:
        rendered += f' dir="{direction}"'
    if alignment:
        rendered += f' style="text-align: {alignment}"'
    return rendered


def _visible_text(html: str) -> str:
    text = _TAG_PATTERN.sub(" ", html).replace("\xa0", " ")
    return _SPACE_PATTERN.sub(" ", text).strip()


def sanitize_factory_print_terms(value: object) -> str:
    """Return print-safe terms HTML, or an empty string when nothing visible remains."""

    source = str(value or "").replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not source:
        return ""
    parser = _TermsHTMLParser()
    parser.feed(source)
    parser.close()
    while parser.stack:
        parser.parts.append(f"</{parser.stack.pop()}>")
    html = "".join(parser.parts).strip()
    if not _visible_text(html):
        return ""
    return html


__all__ = ["PRINT_TERMS_MAX_LENGTH", "sanitize_factory_print_terms"]
