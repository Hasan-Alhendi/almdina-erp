"""Product presentation defaults; never overwrite site branding settings."""

BRAND_NAME = "MASAR"
ASSET_ROOT = "/assets/almdina_erp/images/masar/"
APP_ICON = ASSET_ROOT + "MASAR-icon-light.svg"
LOGIN_LOGO = ASSET_ROOT + "MASAR-03-horizontal-rtl-full-full-color-white.svg"
SPLASH_LOGO = ASSET_ROOT + "MASAR-02-stacked-no-tagline-full-color-white.svg"
FAVICON = ASSET_ROOT + "favicon-dark.svg"
LEGACY_ICON = "/assets/almdina_erp/images/factory-app.svg"


def website_branding_context(context):
    """Use native website rendering without changing authentication controllers."""
    import frappe

    request = getattr(frappe.local, "request", None)
    if request is None:
        return
    path = request.path.rstrip("/")
    if path == "/desk" or path.startswith("/desk/"):
        if context.get("app_name") in (None, "", "Frappe", "Almdina ERP"):
            context["app_name"] = frappe._(BRAND_NAME)
        return
    if path not in ("/login", "/update-password"):
        return

    # The native login controller already resolves Website > Navbar > hooks.
    # Preserve explicit customer logos, but replace framework defaults in auth only.
    if not (frappe.get_website_settings("app_logo") or frappe.get_cached_value(
        "Navbar Settings", "Navbar Settings", "app_logo"
    )) or context.get("logo") == LEGACY_ICON:
        context["logo"] = LOGIN_LOGO
    name = frappe._(BRAND_NAME)
    if context.get("title") and name not in context["title"]:
        context["title"] = f'{frappe._(context["title"])} - {name}'
