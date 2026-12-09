from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "public" / "js" / "customer" / "customer_list_mobile_toolbar.js"
CSS = ROOT / "public" / "css" / "customer_list_mobile_toolbar.css"
DCO_CSS = ROOT / "public" / "css" / "door_cutting_order_responsive.css"
MANIFEST = ROOT / "frontend_assets.py"


def test_customer_mobile_toolbar_is_scoped_and_keeps_the_order_list_contract():
    js = JS.read_text(encoding="utf-8")
    css = CSS.read_text(encoding="utf-8")
    dco_css = DCO_CSS.read_text(encoding="utf-8")
    manifest = MANIFEST.read_text(encoding="utf-8")

    assert '"Customer": "public/js/customer/customer_list_mobile_toolbar.js"' in manifest
    assert '"Door Cutting Order": "public/js/door_cutting_order/list_view/door_cutting_order_list.js"' in manifest
    assert "Object.assign({}, existing" in js
    assert 'fieldName(node) === "name"' in js
    assert 'tagSlot(node, "secondary")' in js
    assert "MutationObserver" not in js
    assert ".dco-order-list" not in css
    assert ".alm-standard-list--mobile" in css
    assert '"Edge Banding Type": "public/js/customer/customer_list_mobile_toolbar.js"' in manifest
    assert '"Edge Banding Type"' in js
    assert "alm-edge-banding-list--mobile" in js
    assert '"Role": "public/js/customer/customer_list_mobile_toolbar.js"' in manifest
    assert "alm-role-list--mobile" in js
    assert "minmax(0, 1fr)" in css
    assert 'data-alm-customer-toolbar-slot="search"' in css
    assert 'data-alm-customer-toolbar-slot="refresh"' in css
    assert 'data-alm-customer-toolbar-slot="filter"' in css
    assert 'data-alm-customer-toolbar-slot="sort"' in css
    assert ":has(.input-group-btn)" in css
    assert ".match-type-dropdown-menu" in css
    assert "@media (max-width: 359px)" in css
    assert "overflow: visible" in css
    assert "alm-customer-list" not in dco_css
