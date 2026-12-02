"""Read-only sizes for the Desk HTML document and its boot payload.

Run through the site process:

    bench --site site1.local execute \
      almdina_erp.tests.frontend_boot_payload_measurement.measure_desk_html_payload

The result contains byte sizes, counts, hook paths, and component names.
It does not return boot values, cookies, tokens, messages, or user identifiers.
"""

from __future__ import annotations

import gzip
import re
from collections import defaultdict
from typing import Any, Callable


SERIALIZER = Callable[[Any], str]
TOP_LEVEL_LIMIT = 40
CHILD_LIMIT = 12
REDACTED_KEY = "[redacted-key]"
VALUE_ONLY_CONTAINERS = frozenset(
    {
        "__messages",
        "user_info",
        "frequently_visited_links",
        "ipinfo",
        "change_log",
        "notes",
    }
)
EMAIL_KEY = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SCRIPT_RE = re.compile(r"<script\b([^>]*)>(.*?)</script>", re.IGNORECASE | re.DOTALL)
STYLE_RE = re.compile(r"<style\b[^>]*>(.*?)</style>", re.IGNORECASE | re.DOTALL)
SRC_RE = re.compile(r"""\bsrc\s*=\s*["']([^"']+)["']""", re.IGNORECASE)
HREF_RE = re.compile(r"""<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']""", re.IGNORECASE)


def utf8_size(value: str) -> int:
    return len(value.encode("utf-8"))


def json_size(value: Any, dumps: SERIALIZER) -> int:
    return utf8_size(dumps(value))


def gzip_size(value: bytes) -> int:
    return len(gzip.compress(value, mtime=0))


def safe_key(key: Any) -> str:
    text = str(key)
    if "@" in text or EMAIL_KEY.match(text) or len(text) > 80:
        return REDACTED_KEY
    return text


def translation_stats(messages: Any, dumps: SERIALIZER) -> dict[str, int]:
    if not isinstance(messages, dict):
        return {
            "present": 0,
            "keys": 0,
            "bytes": json_size(messages, dumps),
            "identity_keys": 0,
            "identity_bytes": 0,
            "empty_values": 0,
        }
    identity = {key: value for key, value in messages.items() if key == value}
    empty_values = sum(1 for value in messages.values() if value == "")
    return {
        "present": 1,
        "keys": len(messages),
        "bytes": json_size(messages, dumps),
        "identity_keys": len(identity),
        "identity_bytes": json_size(identity, dumps) if identity else 0,
        "empty_values": empty_values,
        "without_identity_bytes": json_size(
            {key: value for key, value in messages.items() if key != value},
            dumps,
        ),
    }


def summarize_value(
    value: Any,
    dumps: SERIALIZER,
    *,
    depth: int = 0,
    container: str | None = None,
) -> dict[str, Any]:
    size = json_size(value, dumps)
    summary: dict[str, Any] = {"bytes": size, "type": type(value).__name__}
    if isinstance(value, dict):
        summary["keys"] = len(value)
    elif isinstance(value, (list, tuple)):
        summary["count"] = len(value)
    elif isinstance(value, str):
        summary["chars"] = len(value)

    if container in VALUE_ONLY_CONTAINERS or depth >= 2 or size < 4096:
        return summary

    if isinstance(value, dict):
        children = []
        for key, child in value.items():
            item = summarize_value(child, dumps, depth=depth + 1, container=str(key))
            item["key"] = safe_key(key)
            children.append(item)
        children.sort(key=lambda item: item["bytes"], reverse=True)
        summary["children"] = children[:CHILD_LIMIT]
        summary["children_omitted"] = max(0, len(children) - CHILD_LIMIT)
    elif isinstance(value, list) and value and all(isinstance(item, dict) for item in value[:30]):
        summary["grouped_item_keys"] = _grouped_list_keys(value, dumps)
    return summary


def _grouped_list_keys(items: list[dict[str, Any]], dumps: SERIALIZER) -> list[dict[str, int | str]]:
    totals: dict[str, int] = defaultdict(int)
    for item in items:
        for key, value in item.items():
            totals[safe_key(key)] += json_size(value, dumps)
    ranked = sorted(totals.items(), key=lambda item: item[1], reverse=True)
    return [{"key": key, "bytes": size} for key, size in ranked[:CHILD_LIMIT]]


def summarize_docs(docs: Any, dumps: SERIALIZER) -> list[dict[str, int | str]]:
    if not isinstance(docs, list):
        return []
    groups: dict[str, dict[str, int]] = {}
    for doc in docs:
        if isinstance(doc, dict):
            kind = safe_key(doc.get("doctype") or "unknown")
        else:
            kind = type(doc).__name__
        group = groups.setdefault(kind, {"count": 0, "bytes": 0})
        group["count"] += 1
        group["bytes"] += json_size(doc, dumps)
    ranked = [
        {"doctype": kind, "count": group["count"], "bytes": group["bytes"]}
        for kind, group in groups.items()
    ]
    ranked.sort(key=lambda item: int(item["bytes"]), reverse=True)
    return ranked


def split_html(html: str) -> dict[str, int]:
    styles = STYLE_RE.findall(html)
    scripts = SCRIPT_RE.findall(html)
    inline_script_bytes = 0
    external_script_tags = 0
    boot_literal_bytes = 0
    for attrs, body in scripts:
        if SRC_RE.search(attrs):
            external_script_tags += 1
            continue
        inline_script_bytes += utf8_size(body)
        marker = "frappe.boot = "
        if marker not in body:
            continue
        start = body.index(marker) + len(marker)
        # Boot JSON contains semicolons inside strings. The assignment ends at
        # the semicolon that introduces `frappe._messages`.
        end_match = re.search(r";\s*frappe\._messages\s*=", body[start:])
        if end_match:
            boot_literal_bytes = utf8_size(body[start : start + end_match.start()])
    style_bytes = sum(utf8_size(style) for style in styles)
    raw_bytes = utf8_size(html)
    return {
        "html_bytes": raw_bytes,
        "inline_style_bytes": style_bytes,
        "inline_script_bytes": inline_script_bytes,
        "boot_literal_bytes": boot_literal_bytes,
        "inline_script_without_boot_bytes": max(0, inline_script_bytes - boot_literal_bytes),
        "markup_and_tags_bytes": max(0, raw_bytes - style_bytes - inline_script_bytes),
        "external_script_tags": external_script_tags,
        "stylesheet_links": len(HREF_RE.findall(html)),
        "inline_style_blocks": len(styles),
    }


def top_components(rows: list[dict[str, Any]], limit: int = 20) -> list[dict[str, Any]]:
    ranked = sorted(rows, key=lambda row: int(row.get("bytes") or 0), reverse=True)
    return ranked[:limit]


def measure_desk_html_payload() -> dict[str, Any]:
    """Measure the local Desk document without writing the boot cache."""

    import time

    import frappe
    from frappe.boot import get_bootinfo
    from frappe.translate import get_translations_from_apps
    from frappe.utils.data import orjson_dumps
    from frappe.utils.response import json_handler

    started = time.perf_counter()
    original_user = frappe.session.user
    try:
        frappe.set_user("Administrator")
        dumps = lambda value: orjson_dumps(value, default=json_handler)  # noqa: E731
        stored_language = (
            frappe.db.get_value("User", "Administrator", "language")
            or frappe.db.get_single_value("System Settings", "language")
            or "en"
        )
        system_language = frappe.db.get_single_value("System Settings", "language") or ""
        primary = _measure_variant(
            dumps=dumps,
            language=str(stored_language),
            hook_mode="full",
        )
        languages = {}
        for language in ("ar", "en"):
            if language == stored_language:
                languages[language] = {
                    "same_as_primary": 1,
                    "html_bytes": primary["html"]["html_bytes"],
                    "boot_bytes": primary["boot_bytes"],
                    "messages": primary["translations"]["boot_dictionary"],
                }
                continue
            variant = _measure_variant(dumps=dumps, language=language, hook_mode="full")
            languages[language] = {
                "same_as_primary": 0,
                "html_bytes": variant["html"]["html_bytes"],
                "html_gzip_bytes": variant["html_gzip_bytes"],
                "boot_bytes": variant["boot_bytes"],
                "boot_gzip_bytes": variant["boot_gzip_bytes"],
                "messages": variant["translations"]["boot_dictionary"],
            }

        attribution = {
            "full": _owner_totals(primary),
            "without_almdina": _owner_totals(
                _measure_variant(dumps=dumps, language=str(stored_language), hook_mode="without_almdina")
            ),
            "frappe_only": _owner_totals(
                _measure_variant(dumps=dumps, language=str(stored_language), hook_mode="frappe_only")
            ),
        }
        profiles = _measure_user_profiles(dumps)
        getdoctype = _phase1_getdoctype()
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return {
            "measurement": "desk_html_boot_payload",
            "site_language": {
                "administrator_language": stored_language,
                "system_language": system_language,
            },
            "elapsed_ms": elapsed_ms,
            "hooks": _hook_inventory(),
            "primary": primary,
            "languages": languages,
            "owner_attribution": _attribution_delta(attribution),
            "user_profiles": profiles,
            "phase1_getdoctype": getdoctype,
            "linked_startup_assets": _linked_asset_sizes(primary["linked_assets"]),
            "notes": {
                "html_is_rendered_desk_template": primary["html_render"],
                "csrf_is_fixed_length_placeholder": 1,
                "boot_cache_not_written": 1,
                "http_transfer_not_measured": 1,
            },
        }
    finally:
        frappe.set_user(original_user)
        if frappe.db:
            frappe.db.rollback()


def _dumps_boot(boot: Any, dumps: SERIALIZER) -> str:
    return dumps(boot)


def _reset_request_cache() -> None:
    """Drop in-process request memoization between isolated boot builds.

    Frappe reuses ``request_cache`` for the life of one request. A bench
    execution has no request boundary, so a later user would otherwise read
    the first user's memoized workspace objects.
    """

    from collections import defaultdict

    import frappe

    frappe.local.request_cache = defaultdict(dict)


def _measure_variant(dumps: SERIALIZER, language: str, hook_mode: str) -> dict[str, Any]:
    import time

    boot_hooks, extend_hooks = _hook_lists()
    selected_boot, selected_extend = _select_hooks(boot_hooks, extend_hooks, hook_mode)
    started = time.perf_counter()
    with _patched_hook_lists(selected_boot, selected_extend):
        with _forced_language(language):
            _reset_request_cache()
            boot = _assemble_desk_boot()
            boot_text = _dumps_boot(boot, dumps)
    build_ms = int((time.perf_counter() - started) * 1000)
    boot_bytes = utf8_size(boot_text)
    rendered = _render_desk_html(boot, boot_text)
    messages = boot.get("__messages") if isinstance(boot, dict) else None
    components = _boot_components(boot, dumps)
    return {
        "language": language,
        "hook_mode": hook_mode,
        "build_ms": build_ms,
        "boot_bytes": boot_bytes,
        "boot_gzip_bytes": gzip_size(boot_text.encode("utf-8")),
        "boot_without_messages_bytes": json_size(_without_messages(boot), dumps),
        "html": split_html(rendered["html"]),
        "html_gzip_bytes": gzip_size(rendered["html"].encode("utf-8")),
        "html_render": rendered["source"],
        "translations": {
            "boot_dictionary": translation_stats(messages, dumps),
            "apps": _translation_app_stats(language, messages, dumps),
        },
        "almdina_keys": _almdina_key_stats(boot, dumps),
        "permission_keys": _permission_key_stats(boot, dumps),
        "navigation_keys": _navigation_key_stats(boot, dumps),
        "docs_by_doctype": summarize_docs(boot.get("docs") if isinstance(boot, dict) else None, dumps),
        "components": components,
        "serialization_overhead_bytes": max(
            0,
            boot_bytes - sum(int(item.get("bytes") or 0) for item in components),
        ),
        "linked_assets": _linked_asset_paths(rendered["html"]),
    }


def _without_messages(boot: Any) -> dict[str, Any]:
    if not isinstance(boot, dict):
        return {}
    return {key: value for key, value in boot.items() if key != "__messages"}


def _boot_components(boot: Any, dumps: SERIALIZER) -> list[dict[str, Any]]:
    if not isinstance(boot, dict):
        return []
    rows = []
    for key, value in boot.items():
        summary = summarize_value(value, dumps, container=str(key))
        summary["key"] = safe_key(key)
        summary["producer"] = _producer_for_key(str(key))
        rows.append(summary)
    rows.sort(key=lambda item: item["bytes"], reverse=True)
    if len(rows) > TOP_LEVEL_LIMIT:
        omitted = rows[TOP_LEVEL_LIMIT:]
        rows = rows[:TOP_LEVEL_LIMIT]
        rows.append(
            {
                "key": "[remaining-boot-keys]",
                "bytes": sum(item["bytes"] for item in omitted),
                "keys": len(omitted),
                "producer": "mixed",
            }
        )
    return rows


def _producer_for_key(key: str) -> str:
    if key.startswith("almdina_") or key == "allowed_workspaces":
        return "almdina_erp"
    erpnext_keys = {
        "party_account_types",
        "current_fiscal_year",
        "customer_count",
    }
    if key in erpnext_keys:
        return "erpnext"
    return "frappe_or_shared"


def _almdina_key_stats(boot: Any, dumps: SERIALIZER) -> dict[str, Any]:
    if not isinstance(boot, dict):
        return {}
    keys = [key for key in boot if str(key).startswith("almdina_") or key == "allowed_workspaces"]
    rows = [
        {"key": safe_key(key), "bytes": json_size(boot.get(key), dumps)}
        for key in keys
    ]
    rows.sort(key=lambda item: item["bytes"], reverse=True)
    permissions = boot.get("almdina_permissions")
    navigation = boot.get("almdina_navigation")
    nested = permissions.get("navigation") if isinstance(permissions, dict) else None
    duplicate = isinstance(navigation, dict) and isinstance(nested, dict) and navigation == nested
    return {
        "keys": rows,
        "bytes": sum(row["bytes"] for row in rows),
        "navigation_duplicated_inside_permissions": int(duplicate),
        "duplicate_navigation_bytes": json_size(navigation, dumps) if duplicate else 0,
        "shared_shell": int(bool(isinstance(navigation, dict) and navigation.get("shared_shell"))),
        "app_only": int(bool(isinstance(navigation, dict) and navigation.get("app_only"))),
    }


def _permission_key_stats(boot: Any, dumps: SERIALIZER) -> dict[str, Any]:
    if not isinstance(boot, dict):
        return {}
    user = boot.get("user") if isinstance(boot.get("user"), dict) else {}
    permission_fields = [
        "roles",
        "can_select",
        "can_create",
        "can_write",
        "can_read",
        "can_submit",
        "can_cancel",
        "can_delete",
        "can_get_report",
        "allow_modules",
        "all_read",
        "can_search",
        "in_create",
        "can_export",
        "can_import",
        "can_print",
        "can_email",
        "permitted_modules",
    ]
    rows = []
    for field in permission_fields:
        if field in user:
            value = user.get(field)
            rows.append(
                {
                    "key": field,
                    "bytes": json_size(value, dumps),
                    "count": len(value) if isinstance(value, (list, tuple, dict)) else 0,
                }
            )
    rows.sort(key=lambda item: item["bytes"], reverse=True)
    user_permissions = boot.get("user_permissions")
    can_read = user.get("can_read")
    return {
        "user_permission_fields_bytes": sum(row["bytes"] for row in rows),
        "user_permission_fields": rows,
        "user_permissions_bytes": json_size(user_permissions, dumps) if "user_permissions" in boot else 0,
        "user_permissions_count": len(user_permissions) if isinstance(user_permissions, dict) else 0,
        "almdina_permissions_bytes": json_size(boot.get("almdina_permissions"), dumps)
        if "almdina_permissions" in boot
        else 0,
        "can_read_equals_all_read": int(can_read == user.get("all_read")),
        "can_read_equals_can_search": int(can_read == user.get("can_search")),
    }


def _ranked_key_sizes(totals: dict[str, int]) -> list[dict[str, int | str]]:
    ranked = sorted(totals.items(), key=lambda item: item[1], reverse=True)
    return [{"key": key, "bytes": size} for key, size in ranked[:CHILD_LIMIT]]


def _module_sidebar_shape(value: Any, dumps: SERIALIZER) -> dict[str, Any]:
    if not isinstance(value, dict):
        return {"shells": 0, "items": 0, "shell_key_bytes": [], "item_key_bytes": []}
    shell_totals: dict[str, int] = defaultdict(int)
    item_totals: dict[str, int] = defaultdict(int)
    item_count = 0
    for sidebar in value.values():
        if not isinstance(sidebar, dict):
            continue
        for key, child in sidebar.items():
            shell_totals[safe_key(key)] += json_size(child, dumps)
            if key != "items" or not isinstance(child, list):
                continue
            item_count += len(child)
            for item in child:
                if isinstance(item, dict):
                    for item_key, item_value in item.items():
                        item_totals[safe_key(item_key)] += json_size(item_value, dumps)
    return {
        "shells": len(value),
        "items": item_count,
        "shell_key_bytes": _ranked_key_sizes(shell_totals),
        "item_key_bytes": _ranked_key_sizes(item_totals),
    }


def _navigation_key_stats(boot: Any, dumps: SERIALIZER) -> dict[str, Any]:
    if not isinstance(boot, dict):
        return {}
    keys = (
        "module_sidebars",
        "dock",
        "app_data",
        "apps_data",
        "entity_module",
        "canonical_shell",
        "home_shell",
        "app_rail_host",
        "desktop_icons",
        "sidebar_pages",
        "workspaces",
        "module_wise_workspaces",
        "page_info",
    )
    rows = []
    for key in keys:
        if key not in boot:
            continue
        value = boot.get(key)
        row: dict[str, Any] = {"key": key, "bytes": json_size(value, dumps)}
        if isinstance(value, dict):
            row["keys"] = len(value)
        elif isinstance(value, list):
            row["count"] = len(value)
        rows.append(row)
    rows.sort(key=lambda item: item["bytes"], reverse=True)
    return {
        "bytes": sum(row["bytes"] for row in rows),
        "keys": rows,
        "module_sidebar_shape": _module_sidebar_shape(boot.get("module_sidebars"), dumps),
    }


def _translation_app_stats(language: str, messages: Any, dumps: SERIALIZER) -> list[dict[str, int | str]]:
    import frappe
    from frappe.translate import get_translations_from_apps

    rows = []
    key_sets: dict[str, set[Any]] = {}
    for app in frappe.get_installed_apps():
        catalog = get_translations_from_apps(language, apps=[app]) or {}
        key_sets[app] = set(catalog)
        rows.append(
            {
                "app": app,
                "keys": len(catalog),
                "bytes": json_size(catalog, dumps),
                "identity_keys": sum(1 for key, value in catalog.items() if key == value),
            }
        )
    merged_keys = set(messages) if isinstance(messages, dict) else set()
    overlap_keys = 0
    seen: set[Any] = set()
    for keys in key_sets.values():
        overlap_keys += len(keys & seen)
        seen.update(keys)
    rows.append(
        {
            "app": "[merged-boot-dictionary]",
            "keys": len(merged_keys),
            "bytes": json_size(messages, dumps) if isinstance(messages, dict) else 0,
            "identity_keys": 0,
            "cross_app_overlapping_keys": overlap_keys,
        }
    )
    rows.sort(key=lambda item: int(item["bytes"]), reverse=True)
    return rows


def _assemble_desk_boot() -> Any:
    import frappe
    from frappe.apps import get_apps, get_default_path, is_desk_apps
    from frappe.boot import get_bootinfo
    from frappe.desk.doctype.note.note import get_unseen_notes
    from frappe.utils.change_log import has_app_update_notifications
    from frappe.utils.island import get_ui_islands
    from frappe.utils.legacy_gravatar_cleanup import should_show_gravatar_deletion_prompt
    from frappe.utils.new_navigation_nudge import should_show_new_navigation_prompt

    bootinfo = get_bootinfo()
    bootinfo["metadata_version"] = frappe.client_cache.get_value("metadata_version")
    bootinfo.notes = get_unseen_notes()
    bootinfo.notification_unread_count = frappe.db.count(
        "Notification Log", {"read": 0, "for_user": frappe.session.user}
    )
    bootinfo.assets_json = frappe.utils.get_assets_json()
    bootinfo.ui_islands = get_ui_islands()
    bootinfo.read_only = bool(frappe.flags.read_only)
    for hook in frappe.get_hooks("extend_bootinfo") or []:
        frappe.get_attr(hook)(bootinfo=bootinfo)
    bootinfo["lang"] = frappe.translate.get_user_lang()
    bootinfo["disable_async"] = frappe.conf.disable_async
    bootinfo["setup_complete"] = frappe.is_setup_complete()
    bootinfo["apps_data"] = {
        "apps": get_apps() or [],
        "is_desk_apps": 1 if bool(is_desk_apps(get_apps())) else 0,
        "default_path": get_default_path() or "",
    }
    bootinfo["desk_theme"] = frappe.get_cached_value("User", frappe.session.user, "desk_theme") or "Light"
    user = bootinfo.get("user")
    if isinstance(user, dict):
        user["impersonated_by"] = None
    bootinfo["navbar_settings"] = frappe.client_cache.get_doc("Navbar Settings")
    bootinfo.has_app_updates = has_app_update_notifications()
    bootinfo.show_external_link_warning = frappe.get_system_settings("show_external_link_warning")
    bootinfo.show_gravatar_deletion_prompt = should_show_gravatar_deletion_prompt()
    bootinfo.show_new_navigation_prompt = should_show_new_navigation_prompt()
    return bootinfo


def _render_desk_html(boot: Any, boot_text: str) -> dict[str, str]:
    import frappe
    from frappe.utils.jinja import get_template

    placeholder = "0" * 56
    hooks = frappe.get_hooks()
    if not getattr(frappe.local, "preload_assets", None):
        frappe.local.preload_assets = {"script": [], "style": [], "icons": []}
    context = {
        "no_cache": 1,
        "build_version": frappe.utils.get_build_version(),
        "app_include_js": list(hooks.get("app_include_js", []) or [])
        + list(frappe.conf.get("app_include_js", []) or []),
        "app_include_css": list(hooks.get("app_include_css", []) or [])
        + list(frappe.conf.get("app_include_css", []) or []),
        "app_include_icons": list(hooks.get("app_include_icons", []) or []),
        "layout_direction": "rtl" if frappe.local.lang in {"ar", "he", "fa", "ps"} else "ltr",
        "lang": frappe.local.lang,
        "sounds": hooks.get("sounds") or [],
        "boot": boot,
        "desk_theme": (boot.get("desk_theme") if isinstance(boot, dict) else None) or "Light",
        "csrf_token": placeholder,
        "google_analytics_id": "",
        "google_analytics_anonymize_ip": "",
        "app_name": "measurement",
        "dev_server": frappe._dev_server,
        "favicon": "",
    }
    try:
        html = get_template("www/desk.html").render(context)
        if "frappe.boot = " not in html:
            raise RuntimeError("desk template did not emit boot")
        return {"html": html, "source": "www/desk.html"}
    except Exception as error:
        html = (
            "<!DOCTYPE html><html><body><script>"
            f"frappe.boot = {boot_text};"
            f'frappe.csrf_token = "{placeholder}";'
            "</script></body></html>"
        )
        return {"html": html, "source": f"fallback:{type(error).__name__}"}


def _hook_lists() -> tuple[list[str], list[str]]:
    import frappe

    return (
        [str(item) for item in (frappe.get_hooks("boot_session") or [])],
        [str(item) for item in (frappe.get_hooks("extend_bootinfo") or [])],
    )


def _hook_inventory() -> dict[str, list[str]]:
    boot_hooks, extend_hooks = _hook_lists()
    return {"boot_session": boot_hooks, "extend_bootinfo": extend_hooks}


def _select_hooks(
    boot_hooks: list[str],
    extend_hooks: list[str],
    mode: str,
) -> tuple[list[str], list[str]]:
    if mode == "full":
        return boot_hooks, extend_hooks

    def keep(hook: str) -> bool:
        if mode == "without_almdina":
            return not hook.startswith("almdina_erp.")
        if mode == "frappe_only":
            return hook.startswith("frappe.")
        return True

    return (
        [hook for hook in boot_hooks if keep(hook)],
        [hook for hook in extend_hooks if keep(hook)],
    )


class _patched_hook_lists:
    def __init__(self, boot_hooks: list[str], extend_hooks: list[str]) -> None:
        self.boot_hooks = boot_hooks
        self.extend_hooks = extend_hooks
        self._saved_boot: list[str] = []
        self._saved_extend: list[str] = []

    def __enter__(self) -> None:
        import frappe

        boot_list = frappe.get_hooks("boot_session")
        extend_list = frappe.get_hooks("extend_bootinfo")
        self._saved_boot = list(boot_list)
        self._saved_extend = list(extend_list)
        boot_list[:] = self.boot_hooks
        extend_list[:] = self.extend_hooks

    def __exit__(self, exc_type, exc, traceback) -> None:
        import frappe

        frappe.get_hooks("boot_session")[:] = self._saved_boot
        frappe.get_hooks("extend_bootinfo")[:] = self._saved_extend


class _forced_language:
    def __init__(self, language: str) -> None:
        self.language = language
        self._original = None

    def __enter__(self) -> None:
        import frappe.translate

        self._original = frappe.translate.get_user_lang

        def forced(user: str | None = None) -> str:
            return self.language

        frappe.translate.get_user_lang = forced

    def __exit__(self, exc_type, exc, traceback) -> None:
        import frappe.translate

        if self._original is not None:
            frappe.translate.get_user_lang = self._original


def _owner_totals(measurement: dict[str, Any]) -> dict[str, int]:
    return {
        "html_bytes": int(measurement["html"]["html_bytes"]),
        "boot_bytes": int(measurement["boot_bytes"]),
        "messages_bytes": int(measurement["translations"]["boot_dictionary"]["bytes"]),
        "almdina_bytes": int(measurement["almdina_keys"]["bytes"]),
    }


def _attribution_delta(stages: dict[str, dict[str, int]]) -> dict[str, Any]:
    full = stages["full"]
    without_almdina = stages["without_almdina"]
    frappe_only = stages["frappe_only"]
    return {
        "stages": stages,
        "boot_bytes": {
            "frappe": frappe_only["boot_bytes"],
            "erpnext_delta": without_almdina["boot_bytes"] - frappe_only["boot_bytes"],
            "almdina_delta": full["boot_bytes"] - without_almdina["boot_bytes"],
            "full": full["boot_bytes"],
        },
        "html_bytes": {
            "frappe": frappe_only["html_bytes"],
            "erpnext_delta": without_almdina["html_bytes"] - frappe_only["html_bytes"],
            "almdina_delta": full["html_bytes"] - without_almdina["html_bytes"],
            "full": full["html_bytes"],
        },
        "messages_bytes": {
            "frappe": frappe_only["messages_bytes"],
            "erpnext_delta": without_almdina["messages_bytes"] - frappe_only["messages_bytes"],
            "almdina_delta": full["messages_bytes"] - without_almdina["messages_bytes"],
            "full": full["messages_bytes"],
        },
    }


def _measure_user_profiles(dumps: SERIALIZER) -> list[dict[str, Any]]:
    import frappe

    rows = frappe.db.sql(
        """
        select user.name, count(role.name) as role_count
        from `tabUser` user
        left join `tabHas Role` role
          on role.parent = user.name and role.parenttype = 'User'
        where user.enabled = 1 and user.user_type = 'System User' and user.name != 'Administrator'
        group by user.name
        order by role_count desc, user.name asc
        """,
        as_dict=True,
    )
    if not rows:
        return []
    selected = [("broad_role_user", rows[0]["name"])]
    if len(rows) > 1:
        selected.append(("limited_role_user", rows[-1]["name"]))
    middle = rows[len(rows) // 2]
    if middle["name"] not in {name for _, name in selected}:
        selected.append(("median_role_user", middle["name"]))

    profiles = []
    for label, user_name in selected:
        frappe.set_user(user_name)
        language = (
            frappe.db.get_value("User", user_name, "language")
            or frappe.db.get_single_value("System Settings", "language")
            or "en"
        )
        try:
            measured = _measure_variant(dumps=dumps, language=str(language), hook_mode="full")
        except Exception as error:
            profiles.append(
                {
                    "profile": label,
                    "role_count": next(int(row["role_count"]) for row in rows if row["name"] == user_name),
                    "language": language,
                    "boot_error": type(error).__name__,
                }
            )
            continue
        almdina_keys = measured["almdina_keys"]
        profiles.append(
            {
                "profile": label,
                "role_count": next(int(row["role_count"]) for row in rows if row["name"] == user_name),
                "language": language,
                "html_bytes": measured["html"]["html_bytes"],
                "html_gzip_bytes": measured["html_gzip_bytes"],
                "boot_bytes": measured["boot_bytes"],
                "messages_bytes": measured["translations"]["boot_dictionary"]["bytes"],
                "almdina_bytes": almdina_keys["bytes"],
                "navigation_bytes": measured["navigation_keys"]["bytes"],
                "permission_bytes": measured["permission_keys"]["user_permission_fields_bytes"]
                + measured["permission_keys"]["almdina_permissions_bytes"],
                "shared_shell": almdina_keys["shared_shell"],
                "app_only": almdina_keys["app_only"],
            }
        )
    return profiles


def _linked_asset_paths(html: str) -> dict[str, list[str]]:
    scripts = []
    for attrs, _body in SCRIPT_RE.findall(html):
        match = SRC_RE.search(attrs)
        if match:
            scripts.append(match.group(1).split("?", 1)[0])
    styles = [match.split("?", 1)[0] for match in HREF_RE.findall(html)]
    return {"scripts": scripts, "styles": styles}


def _linked_asset_sizes(paths: dict[str, list[str]]) -> dict[str, Any]:
    from pathlib import Path

    import frappe

    site_assets = Path(frappe.get_site_path("..", "assets"))
    rows = []
    for kind, values in paths.items():
        for path in values:
            relative = path.removeprefix("/assets/")
            candidate = site_assets / relative
            size = candidate.stat().st_size if candidate.is_file() else 0
            rows.append({"kind": kind, "path": path, "file_bytes": size, "found": int(candidate.is_file())})
    return {
        "separate_request_count": len(rows),
        "found_file_bytes": sum(row["file_bytes"] for row in rows),
        "missing_files": sum(1 for row in rows if not row["found"]),
        "largest": sorted(rows, key=lambda row: row["file_bytes"], reverse=True)[:15],
    }


def _phase1_getdoctype() -> dict[str, int]:
    from almdina_erp.tests.frontend_performance_measurement import measure_dco_getdoctype_payload

    return measure_dco_getdoctype_payload()
