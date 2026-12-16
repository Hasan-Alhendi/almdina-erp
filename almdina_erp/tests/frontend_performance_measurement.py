"""Read-only local measurements for the DCO getdoctype payload.

Run through the site's Frappe process so hooks and user settings match the local
site, for example:

    bench --site site1.local execute \
      almdina_erp.tests.frontend_performance_measurement.measure_dco_getdoctype_payload

The result contains sizes only. It never returns document data, cookies, tokens,
or the serialized payload itself.
"""

from __future__ import annotations

import copy
import gzip


EMBEDDED_ASSET_KEYS = (
    "__js",
    "__list_js",
    "__custom_js",
    "__calendar_js",
    "__tree_js",
    "__print_formats",
)


def measure_dco_getdoctype_payload() -> dict[str, int]:
    import frappe
    from frappe.desk.form.load import get_meta_bundle, get_user_settings

    docs = get_meta_bundle("Door Cutting Order")
    user_settings = get_user_settings("Door Cutting Order")
    response = {"docs": docs, "user_settings": user_settings}

    def encoded(value) -> bytes:
        return frappe.as_json(value).encode("utf-8")

    primary = docs[0]
    primary_without_assets = copy.deepcopy(primary)
    component_sizes = {
        f"{key}_bytes": len(encoded(primary_without_assets.pop(key, None)))
        for key in EMBEDDED_ASSET_KEYS
    }
    metadata_without_assets = [primary_without_assets, *docs[1:]]
    raw_response = encoded(response)

    return {
        "response_bytes": len(raw_response),
        "response_gzip_bytes": len(gzip.compress(raw_response)),
        **component_sizes,
        "primary_metadata_without_assets_bytes": len(encoded(primary_without_assets)),
        "child_metadata_bytes": len(encoded(docs[1:])),
        "metadata_without_assets_bytes": len(encoded(metadata_without_assets)),
        "user_settings_bytes": len(encoded(user_settings)),
        "docs_count": len(docs),
    }
