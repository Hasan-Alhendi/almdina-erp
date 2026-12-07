import csv
import importlib.util
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from almdina_erp import branding, hooks


class TestMasarBranding(unittest.TestCase):
    def test_native_app_registration_and_local_assets(self):
        self.assertEqual(hooks.app_name, "almdina_erp")
        self.assertEqual(hooks.app_title, "MASAR")
        self.assertEqual(hooks.add_to_apps_screen[0]["route"], "/desk/almdina-erp")
        self.assertEqual(hooks.add_to_apps_screen[0]["logo"], branding.APP_ICON)
        root = Path(branding.__file__).parent
        for url in (branding.APP_ICON, branding.LOGIN_LOGO, branding.SPLASH_LOGO, branding.FAVICON):
            asset = root / "public" / url.removeprefix("/assets/almdina_erp/")
            self.assertTrue(asset.is_file(), asset)
        with (root / "translations/ar.csv").open(encoding="utf-8") as catalog:
            self.assertIn(["MASAR", "مسار"], list(csv.reader(catalog)))

    def test_auth_context_default_and_customer_override(self):
        for path in ("/login", "/update-password", "/other"):
            for custom in (None, "/files/customer.svg"):
                with self.subTest(path=path, custom=custom):
                    frappe = SimpleNamespace(
                        local=SimpleNamespace(request=SimpleNamespace(path=path)),
                        get_website_settings=lambda key: custom,
                        get_cached_value=lambda *args: None,
                        _=lambda value: "مسار" if value == "MASAR" else value,
                    )
                    context = {"logo": custom or "/default.svg", "title": "Login"}
                    with patch.dict(sys.modules, {"frappe": frappe}):
                        branding.website_branding_context(context)
                        branding.website_branding_context(context)
                    auth = path != "/other"
                    self.assertEqual(context["logo"], custom or (branding.LOGIN_LOGO if auth else "/default.svg"))
                    self.assertEqual(context["title"], "Login - مسار" if auth else "Login")

    def test_existing_desktop_icon_migration_is_idempotent(self):
        rows = [
            {"name": "Almdina ERP", "label": "Almdina ERP", "logo_url": branding.LEGACY_ICON},
            {"name": "Custom", "label": "Customer", "logo_url": "/files/customer.svg"},
        ]
        writes = []

        def set_value(doctype, name, values, **kwargs):
            writes.append(name)
            next(row for row in rows if row["name"] == name).update(values)

        frappe = SimpleNamespace(
            db=SimpleNamespace(exists=lambda *args: True, set_value=set_value),
            get_all=lambda *args, **kwargs: rows,
        )
        path = Path(branding.__file__).parent / "almdina_erp/infrastructure/frappe/native_app_navigation.py"
        spec = importlib.util.spec_from_file_location("branding_navigation_test", path)
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"frappe": frappe}):
            spec.loader.exec_module(module)
            self.assertTrue(module._sync_desktop_icon_branding())
            self.assertFalse(module._sync_desktop_icon_branding())
        self.assertEqual(writes, ["Almdina ERP"])
        self.assertEqual(rows[0]["label"], "MASAR")
        self.assertEqual(rows[0]["logo_url"], branding.APP_ICON)
        self.assertEqual(rows[1]["logo_url"], "/files/customer.svg")
