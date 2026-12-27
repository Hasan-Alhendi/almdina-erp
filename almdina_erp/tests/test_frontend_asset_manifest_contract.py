from __future__ import annotations

import hashlib
import runpy
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
HOOKS = ROOT / "hooks.py"
MANIFEST = ROOT / "frontend_assets.py"
GLOBAL_BUNDLE = ROOT / "public" / "js" / "almdina_global.bundle.js"

def test_hooks_delegate_frontend_assets_to_one_manifest():
    hooks_source = HOOKS.read_text(encoding="utf-8")
    assert "from almdina_erp.frontend_assets import (" in hooks_source
    assert "app_include_js = [" not in hooks_source
    assert "doctype_js = {" not in hooks_source
    assert "doctype_list_js = {" not in hooks_source

    hooks = runpy.run_path(str(HOOKS))
    manifest = runpy.run_path(str(MANIFEST))
    for name in ("app_include_css", "app_include_js", "doctype_js", "doctype_list_js"):
        assert hooks[name] == manifest[name]


def test_global_asset_order_is_frozen_during_manifest_extraction():
    manifest = runpy.run_path(str(MANIFEST))
    css = manifest["app_include_css_sources"]
    js = manifest["app_include_js_sources"]
    assert manifest["app_include_css"] == ["almdina_global.bundle.css"]
    assert manifest["app_include_js"] == ["almdina_global.bundle.js"]
    responsive = "/assets/almdina_erp/css/door_cutting_order_responsive.css"
    presentation = "/assets/almdina_erp/css/door_cutting_order_form_presentation.css?v=11"
    version_timeline = "/assets/almdina_erp/css/door_cutting_order_version_timeline.css?v=7"
    sidebar = "/assets/almdina_erp/css/door_cutting_order_form_sidebar.css"
    assert css.count(presentation) == 1
    assert css.count(version_timeline) == 1
    assert css.count(sidebar) == 1
    assert css.index(responsive) < css.index(presentation) < css.index(version_timeline) < css.index(sidebar)
    assert len(js) == len(set(js)), "global app scripts must not be loaded twice"


def test_global_bundle_imports_match_manifest_sources_in_order():
    manifest = runpy.run_path(str(MANIFEST))
    expected = [asset.split("/js/", 1)[1].split("?", 1)[0] for asset in manifest["app_include_js_sources"]]
    imports = re.findall(r'^import "\./(.+)";$', GLOBAL_BUNDLE.read_text(encoding="utf-8"), flags=re.MULTILINE)
    assert imports == expected
    assert "door_cutting_order/official_cache/door_cutting_order_cache.js" in imports


def test_addons_modal_stylesheet_url_tracks_css_content() -> None:
    """Reject missing or stale cache revisions for raw, non-fingerprinted /assets CSS."""
    css_file = ROOT / "public" / "css" / "door_cutting_order_extra_addons.css"
    raw = css_file.read_bytes()
    git_blob = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
    url = "/assets/almdina_erp/css/door_cutting_order_extra_addons.css"
    css = runpy.run_path(str(MANIFEST))["app_include_css_sources"]
    matches = [asset for asset in css if asset.split("?")[0] == url]
    assert matches == [f"{url}?v={git_blob[:12]}"], (
        "Add-ons CSS must use its content fingerprint to avoid stale browser styles."
    )


def test_door_cutting_order_asset_order_is_frozen_during_manifest_extraction():
    manifest = runpy.run_path(str(MANIFEST))
    critical = manifest["doctype_js"]["Door Cutting Order"]
    bundled = manifest["door_cutting_order_form_bundle_sources"]
    context = "public/js/door_cutting_order/core/door_cutting_order_document_context.js"
    sidebar = "public/js/door_cutting_order/core/door_cutting_order_form_sidebar_controller.js"
    owner = "public/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js"
    bootstrap = "public/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js"
    edit = "public/js/door_cutting_order/core/door_cutting_order_edit_session_coordinator.js"
    header = "public/js/door_cutting_order/responsive/door_cutting_order_header_ux.js"
    action_icons = "public/js/door_cutting_order/core/door_cutting_order_page_action_icons.js"
    toolbar = "public/js/door_cutting_order/core/door_cutting_order_toolbar_stability_ux.js"
    assert critical == [context, owner, bootstrap]
    for asset in (sidebar, edit, header, action_icons, toolbar):
        assert bundled.count(asset) == 1, asset
    assert bundled.index(sidebar) < bundled.index(edit)
    assert bundled.index(edit) < bundled.index(header) < bundled.index(action_icons) < bundled.index(toolbar)
    assert manifest["doctype_js"]["Edge Banding Type"] == "public/js/edge_banding_type_ux.js"
    assert manifest["doctype_js"]["Production Routing"] == "public/js/production_routing_ux.js"
    assert manifest["doctype_js"]["Role"] == "public/js/role_form_ux.js"
    assert "Replacement Piece" not in manifest["doctype_js"]
    assert manifest["doctype_list_js"] == {
        "Door Cutting Order": "public/js/door_cutting_order/list_view/door_cutting_order_list.js",
        "Customer": "public/js/customer/customer_list_mobile_toolbar.js",
        "Edge Banding Type": "public/js/customer/customer_list_mobile_toolbar.js",
        "Role": "public/js/customer/customer_list_mobile_toolbar.js",
    }
