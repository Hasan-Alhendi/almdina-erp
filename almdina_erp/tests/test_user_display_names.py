"""Display-name helpers for activity / system Comment presentation."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.orders.user_display_names import (
    choose_user_display_name,
    collect_unique_user_ids,
    looks_like_email,
)
from almdina_erp.almdina_erp.services.user_display_name_service import (
    actor_display_name,
    attach_user_labels,
    resolve_user_display_names,
)

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "translations" / "ar.csv"
DRAWING = ROOT / "almdina_erp" / "services" / "drawing_approval_service.py"
LIFECYCLE = ROOT / "almdina_erp" / "services" / "order_lifecycle_service.py"
OPS = ROOT / "almdina_erp" / "services" / "order_operations_activity_service.py"
ADAPTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_version_timeline_adapter.js"
)


class TestUserDisplayNameContracts(FrappeTestCase):
    def test_source_contract(self) -> None:
        catalog = CATALOG.read_text(encoding="utf-8")
        drawing = DRAWING.read_text(encoding="utf-8")
        lifecycle = LIFECYCLE.read_text(encoding="utf-8")
        ops = OPS.read_text(encoding="utf-8")
        adapter = ADAPTER.read_text(encoding="utf-8")

        self.assertIn("Unknown user,مستخدم غير معروف", catalog)
        self.assertIn("actor_display_name", drawing)
        self.assertIn("actor_display_name", lifecycle)
        self.assertIn("attach_user_labels", ops)
        self.assertIn("resolveUserDisplayName", adapter)
        self.assertIn("rewriteSystemCommentActor", adapter)
        self.assertIn("rememberActivityUserLabels", adapter)

    def test_choose_never_returns_email(self) -> None:
        self.assertTrue(looks_like_email("a@b.com"))
        self.assertEqual(
            choose_user_display_name(
                "a@b.com",
                "أحمد محمد",
                unknown="Unknown user",
            ),
            "أحمد محمد",
        )
        self.assertEqual(
            choose_user_display_name(
                "a@b.com",
                "a@b.com",
                unknown="Unknown user",
            ),
            "Unknown user",
        )
        self.assertEqual(
            choose_user_display_name(
                "shop-floor-1",
                "",
                unknown="Unknown user",
            ),
            "shop-floor-1",
        )
        self.assertEqual(
            collect_unique_user_ids(["a", "a", "", "b"], {"x": "c"}),
            ["a", "b", "c"],
        )


class TestUserDisplayNameResolution(FrappeTestCase):
    def test_resolve_batch_and_attach_labels(self) -> None:
        with patch(
            "almdina_erp.almdina_erp.services.user_display_name_service.frappe.get_all",
            return_value=[
                frappe._dict(name="ahmad@example.com", full_name="أحمد محمد"),
                frappe._dict(name="jane@example.com", full_name="Jane Doe"),
            ],
        ):
            labels = resolve_user_display_names(
                ["ahmad@example.com", "jane@example.com", "missing@example.com"]
            )
            self.assertEqual(labels["ahmad@example.com"], "أحمد محمد")
            self.assertEqual(labels["jane@example.com"], "Jane Doe")
            self.assertNotIn("@", labels["missing@example.com"])

            payload = attach_user_labels(
                {
                    "events": [
                        {
                            "owner": "ahmad@example.com",
                            "approved_by": "jane@example.com",
                            "details": {"assignee": "missing@example.com"},
                        }
                    ]
                }
            )
        self.assertIn("user_labels", payload)
        self.assertEqual(payload["user_labels"]["ahmad@example.com"], "أحمد محمد")

    def test_actor_display_name_for_explicit_user(self) -> None:
        with patch(
            "almdina_erp.almdina_erp.services.user_display_name_service.resolve_user_display_names",
            return_value={"ahmad@example.com": "أحمد محمد"},
        ):
            self.assertEqual(actor_display_name("ahmad@example.com"), "أحمد محمد")