"""Allowlisted HTML for factory terms printed on customer documents."""

from __future__ import annotations

import re
from html import escape
from html.parser import HTMLParser

PRINT_TERMS_MAX_LENGTH = 20000
_ALLOWED_TAGS = frozenset(
    {
        "p",
        "br",
        "strong",
        "b",
        "em",
        "i",
        "u",
        "s",
        "strike",
        "del",
        "sub",
        "sup",
        "span",
        "ol",
        "ul",
        "li",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "blockquote",
        "a",
        "table",
        "thead",
        "tbody",
        "tfoot",
        "tr",
        "th",
        "td",
    }
)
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
_ALIGNMENT_CLASS = {
    "ql-align-left": "left",
    "ql-align-right": "right",
    "ql-align-center": "center",
    "ql-align-justify": "justify",
}
_TEXT_ALIGN = re.compile(
    r"^(left|right|center|justify|start|end)$",
    re.IGNORECASE,
)
_FONT_SIZES = frozenset(
    {
        "8px",
        "9px",
        "10px",
        "11px",
        "12px",
        "13px",
        "14px",
        "15px",
        "16px",
        "18px",
        "20px",
        "22px",
        "24px",
        "32px",
        "36px",
        "40px",
        "48px",
        "54px",
        "64px",
        "96px",
        "128px",
    }
)
_STYLE_ORDER = (
    "text-align",
    "direction",
    "color",
    "background-color",
    "font-size",
    "font-weight",
    "font-style",
    "text-decoration",
    "padding-inline-start",
)
_NAMED_COLORS = {
    "black": (0, 0, 0),
    "blue": (0, 0, 255),
    "gray": (128, 128, 128),
    "grey": (128, 128, 128),
    "green": (0, 128, 0),
    "orange": (255, 165, 0),
    "red": (255, 0, 0),
    "white": (255, 255, 255),
    "yellow": (255, 255, 0),
}
_HEX_COLOR = re.compile(r"^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$", re.IGNORECASE)
_RGB_COLOR = re.compile(
    r"^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+)\s*)?\)$",
    re.IGNORECASE,
)
_INDENT_PADDING = re.compile(r"^(?:1\.5|3|4\.5|6|7\.5|9|10\.5|12)em$")
_UNSAFE_STYLE = re.compile(
    r"url\s*\(|expression\s*\(|var\s*\(|attr\s*\(|!important|\\|@|<|>|\"|'",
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
        rendered = _safe_attributes(name, attrs)
        if rendered is None:
            return
        self.parts.append(f"<{name}{rendered}>")
        if not self_closing:
            self.stack.append(name)


def _channel(value: str) -> int | None:
    if not value.isdigit():
        return None
    number = int(value)
    if 0 <= number <= 255:
        return number
    return None


def _luminance(red: int, green: int, blue: int) -> float:
    def linear(channel: int) -> float:
        value = channel / 255
        if value <= 0.04045:
            return value / 12.92
        return ((value + 0.055) / 1.055) ** 2.4

    return (
        0.2126 * linear(red)
        + 0.7152 * linear(green)
        + 0.0722 * linear(blue)
    )


def _hex_channels(value: str) -> tuple[int, int, int] | None:
    if not value.startswith("#") or len(value) != 7:
        return None
    try:
        return int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16)
    except ValueError:
        return None


def _canonical_color(value: str) -> str:
    text = str(value or "").strip().lower()
    if not text or _UNSAFE_STYLE.search(text):
        return ""
    named = _NAMED_COLORS.get(text)
    if named:
        return "#{:02x}{:02x}{:02x}".format(*named)
    if _HEX_COLOR.match(text):
        digits = text[1:]
        if len(digits) == 8:
            if digits[6:] != "ff":
                return ""
            digits = digits[:6]
        elif len(digits) == 4:
            if digits[3] != "f":
                return ""
            digits = digits[:3]
        if len(digits) == 3:
            digits = "".join(channel * 2 for channel in digits)
        return f"#{digits}"
    match = _RGB_COLOR.match(text)
    if not match:
        return ""
    channels = tuple(_channel(match.group(index)) for index in (1, 2, 3))
    if any(channel is None for channel in channels):
        return ""
    alpha = match.group(4)
    if alpha and alpha not in {"1", "1.0"}:
        if alpha == "0":
            return ""
        return "rgba({}, {}, {}, {})".format(*channels, alpha)
    return "#{:02x}{:02x}{:02x}".format(*channels)


def _drop_print_invisible_foreground(styles: dict[str, str]) -> None:
    """Drop a near-white foreground that has no dark background.

    Dark-theme editor ink must not be stored as an explicit user color, or it
    disappears on the white print sheet. A light color on a dark background
    stays, because that pair was chosen together.
    """

    channels = _hex_channels(styles.get("color", ""))
    if not channels or _luminance(*channels) < 0.9:
        return
    background = _hex_channels(styles.get("background-color", ""))
    if background and _luminance(*background) < 0.35:
        return
    styles.pop("color", None)


def _style_map(style: str, class_value: str) -> dict[str, str]:
    styles: dict[str, str] = {}
    depth = 0
    buffer: list[str] = []
    declarations: list[str] = []
    for char in str(style or ""):
        if char == "(":
            depth += 1
        elif char == ")" and depth:
            depth -= 1
        if char == ";" and depth == 0:
            declarations.append("".join(buffer))
            buffer = []
            continue
        buffer.append(char)
    if buffer:
        declarations.append("".join(buffer))
    for declaration in declarations:
        if ":" not in declaration or _UNSAFE_STYLE.search(declaration):
            continue
        name, raw_value = declaration.split(":", 1)
        property_name = name.strip().lower()
        value = raw_value.strip().lower()
        if property_name == "text-align" and _TEXT_ALIGN.match(value):
            styles["text-align"] = value
        elif property_name == "direction" and value in {"rtl", "ltr"}:
            styles["direction"] = value
        elif property_name == "color":
            color = _canonical_color(value)
            if color:
                styles["color"] = color
        elif property_name == "background-color":
            color = _canonical_color(value)
            if color:
                styles["background-color"] = color
        elif property_name == "font-size" and value in _FONT_SIZES:
            styles["font-size"] = value
        elif property_name == "font-weight" and value in {"bold", "700"}:
            styles["font-weight"] = "bold"
        elif property_name == "font-style" and value == "italic":
            styles["font-style"] = "italic"
        elif property_name == "padding-inline-start" and _INDENT_PADDING.match(value):
            styles["padding-inline-start"] = value
        elif property_name == "text-decoration":
            tokens = [token for token in value.split() if token in {"underline", "line-through"}]
            if tokens:
                ordered = [token for token in ("underline", "line-through") if token in tokens]
                styles["text-decoration"] = " ".join(ordered)
    alignment = ""
    indent = 0
    for token in str(class_value or "").split():
        class_name = token.strip().lower()
        mapped = _ALIGNMENT_CLASS.get(class_name)
        if mapped:
            alignment = mapped
        elif class_name.startswith("ql-indent-") and class_name.removeprefix("ql-indent-").isdigit():
            indent = max(indent, min(int(class_name.removeprefix("ql-indent-")), 8))
    if alignment and "text-align" not in styles:
        styles["text-align"] = alignment
    if indent:
        amount = indent * 1.5
        styles["padding-inline-start"] = f"{amount:g}em"
    _drop_print_invisible_foreground(styles)
    return styles


def _safe_href(value: str) -> str:
    href = str(value or "").strip()
    if not href or len(href) > 2000:
        return ""
    lowered = href.lower()
    if lowered.startswith(("javascript:", "data:", "vbscript:", "file:")):
        return ""
    if any(char in href for char in ("\n", "\r", "\t", "<", ">", '"', "'", " ")):
        return ""
    if lowered.startswith(("http://", "https://", "mailto:")):
        return escape(href, quote=True)
    if href.startswith("/") and not href.startswith("//") and not href.startswith("/\\"):
        return escape(href, quote=True)
    return ""


def _table_span(value: str) -> str:
    if not str(value or "").isdigit():
        return ""
    number = int(value)
    if 1 <= number <= 12:
        return str(number)
    return ""


def _safe_attributes(tag: str, attrs: list[tuple[str, str | None]]) -> str | None:
    direction = ""
    style = ""
    class_value = ""
    href = ""
    colspan = ""
    rowspan = ""
    for raw_name, raw_value in attrs:
        name = str(raw_name or "").lower()
        value = str(raw_value or "").strip()
        if name.startswith("on"):
            continue
        if name == "dir" and value.lower() in {"rtl", "ltr"}:
            direction = value.lower()
        elif name == "style":
            style = value
        elif name == "class":
            class_value = value
        elif name == "href" and tag == "a":
            href = value
        elif name == "colspan" and tag in {"td", "th"}:
            colspan = _table_span(value)
        elif name == "rowspan" and tag in {"td", "th"}:
            rowspan = _table_span(value)
    if tag == "a":
        href = _safe_href(href)
        if not href:
            return None
    styles = _style_map(style, class_value)
    rendered_style = "; ".join(
        f"{name}: {styles[name]}" for name in _STYLE_ORDER if name in styles
    )
    rendered = ""
    if direction:
        rendered += f' dir="{direction}"'
    if tag == "a":
        rendered += f' href="{href}" rel="noopener noreferrer"'
    if colspan:
        rendered += f' colspan="{colspan}"'
    if rowspan:
        rendered += f' rowspan="{rowspan}"'
    if rendered_style:
        rendered += f' style="{rendered_style}"'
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
