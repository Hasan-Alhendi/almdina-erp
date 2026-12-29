from __future__ import annotations

from types import SimpleNamespace
import unittest
from unittest.mock import patch

from almdina_erp.almdina_erp.services import door_cutting_order_cache_service as cache


class TestDcoOfficialCacheService(unittest.TestCase):
    def test_cache_sanitizer_removes_financial_and_file_surfaces_by_default(self):
        value = {
            "name": "DCO-1",
            "total_cost_usd": 12,
            "customer": "C-1",
            "cutting_plan_html": "<svg>",
            "pieces": [{"width_cm": 10, "edge_cost_usd": 2, "clipped_corner_edge_price_set_by": "u", "clipped_corner_edge_price_set_on": "d"}],
        }

        result = cache._sanitize(value, include_financial=False)

        self.assertEqual(result, {"name": "DCO-1", "customer": "C-1", "pieces": [{"width_cm": 10}]})

    def test_payload_uses_frappe_field_projection_before_serializing(self):
        projected = SimpleNamespace(
            as_dict=lambda no_nulls=False: {
                "name": "DCO-1",
                "modified": "2026-12-14 10:00:00.000001",
                "pieces": [{"width_cm": 10}],
            }
        )
        order = SimpleNamespace(
            name="DCO-1",
            modified="2026-12-14 10:00:00.000001",
            copy_with_fieldlevel_read_permissions=lambda: projected,
        )
        with patch.object(cache, "_can_view_costs", return_value=False):
            result = cache._payload(order)

        self.assertEqual(result["pieces"], [{"width_cm": 10}])
        self.assertEqual(result["_cache_projection_version"], 5)


    def test_version_check_groups_unchanged_changed_and_unavailable(self):
        rows = [
            SimpleNamespace(name="DCO-1", modified="2026-12-14 10:00:00.000001"),
            SimpleNamespace(name="DCO-2", modified="2026-12-14 10:00:00.000003"),
        ]
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache.frappe, "get_list", return_value=rows
        ), patch.object(cache, "_authorized", side_effect=AssertionError("version check loaded a full document")) as authorized, patch.object(
            cache, "_permission_fingerprint", return_value="fp"
        ):
            result = cache.check_order_cache_versions(
                [
                    {"name": "DCO-1", "modified": "2026-12-14 10:00:00.000001", "permission_fingerprint": "fp"},
                    {"name": "DCO-2", "modified": "2026-12-14 10:00:00.000002", "permission_fingerprint": "fp"},
                    {"name": "DCO-3", "modified": "2026-12-14 10:00:00.000001", "permission_fingerprint": "fp"},
                ]
            )
        authorized.assert_not_called()

        self.assertEqual(result["unchanged"], ["DCO-1"])
        self.assertEqual(result["changed"], [{"name": "DCO-2", "modified": "2026-12-14 10:00:00.000003", "cache_revision": 0}])
        self.assertEqual(result["unavailable"], ["DCO-3"])

    def test_version_check_detects_cache_revision_without_modified_change(self):
        rows = [SimpleNamespace(name="DCO-1", modified="same", cache_revision=8)]
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache.frappe, "get_list", return_value=rows
        ), patch.object(cache, "_authorized", side_effect=AssertionError("version check loaded a full document")), patch.object(
            cache, "_permission_fingerprint", return_value="fp"
        ):
            result = cache.check_order_cache_versions([
                {"name": "DCO-1", "modified": "same", "cache_revision": 7}
            ])

        self.assertEqual(result["unchanged"], [])
        self.assertEqual(result["changed"], [{"name": "DCO-1", "modified": "same", "cache_revision": 8}])

    def test_version_check_invalidates_only_order_with_changed_permission_fingerprint(self):
        rows = [
            SimpleNamespace(name="DCO-1", modified="same", cache_revision=1),
            SimpleNamespace(name="DCO-2", modified="same", cache_revision=1),
        ]

        def fingerprint(order=None):
            return "fp-2-new" if order is not None and order.name == "DCO-2" else "global-fp"

        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache.frappe, "get_list", return_value=rows
        ), patch.object(cache, "_authorized", side_effect=AssertionError("version check loaded a full document")), patch.object(
            cache, "_permission_fingerprint", side_effect=fingerprint
        ):
            result = cache.check_order_cache_versions([
                {"name": "DCO-1", "modified": "same", "cache_revision": 1, "permission_fingerprint": "global-fp"},
                {"name": "DCO-2", "modified": "same", "cache_revision": 1, "permission_fingerprint": "fp-2-old"},
            ])

        self.assertEqual(result["unchanged"], ["DCO-1"])
        self.assertEqual(result["permission_changed"], [{"name": "DCO-2", "permission_fingerprint": "fp-2-new"}])
        self.assertEqual(result["changed"], [])


    def test_candidates_are_permission_filtered_by_native_get_list(self):
        rows = [SimpleNamespace(name="DCO-1", modified="m", status="Draft", order_date="d", customer="C")]
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache.frappe, "get_list", return_value=rows
        ) as get_list, patch.object(cache, "_permission_fingerprint", return_value="fp"):
            result = cache.get_order_cache_candidates(1000)

        get_list.assert_called_once()
        self.assertEqual(result, {
            "availability": "available",
            "scope_denied": False,
            "orders": [{"name": "DCO-1", "modified": "m", "cache_revision": 0, "status": "Draft", "order_date": "d", "customer": "C", "permission_fingerprint": "fp", "projection_version": 5}],
            "permission_fingerprint": "fp",
            "projection_version": 5,
        })

    def test_all_cache_apis_return_structured_global_read_denial(self):
        with patch.object(cache.frappe, "has_permission", return_value=False):
            self.assertEqual(cache.get_order_cache_candidates(), {
                "availability": "denied",
                "scope_denied": True,
                "reason": "doctype_read_denied",
                "projection_version": 5,
            })
            self.assertEqual(cache.get_order_cache_batch(["DCO-1"])["scope_denied"], True)
            self.assertEqual(cache.check_order_cache_versions([])["scope_denied"], True)

    def test_single_order_permission_denial_is_unavailable_without_disclosure(self):
        with patch.object(cache.frappe, "get_doc", side_effect=cache.frappe.PermissionError):
            order = cache._authorized("DCO-1")
        self.assertIsNone(order)

    def test_form_open_validation_refuses_incomplete_projection_even_when_versions_match(self):
        order = SimpleNamespace(modified="m", cache_revision=4)
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache, "_authorized", return_value=order
        ), patch.object(cache, "_permission_fingerprint", return_value="fp"):
            result = cache.validate_order_cache_open(
                "DCO-1", "m", 4, "fp", 5, None
            )

        self.assertEqual(result["status"], "cache_miss")
        self.assertEqual(result["reason"], "projection_incomplete_for_form_sync")
        self.assertFalse(result["reuse_allowed"])

    def test_form_open_validation_allows_reuse_of_a_complete_snapshot(self):
        order = SimpleNamespace(modified="m", cache_revision=4)
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache, "_authorized", return_value=order
        ), patch.object(cache, "_permission_fingerprint", return_value="fp"), patch.object(
            cache, "_display_permissions", return_value={"read": 1, "write": 1}
        ):
            result = cache.validate_order_cache_open("DCO-1", "m", 4, "fp", 5, 1)

        self.assertEqual(result["status"], "cache_hit")
        self.assertTrue(result["reuse_allowed"])
        self.assertEqual(result["permissions"], {"read": 1, "write": 1})
        self.assertNotIn("total_cost_usd", result)

    def test_form_snapshot_stores_the_document_without_binary_files_or_hidden_costs(self):
        projected = SimpleNamespace(as_dict=lambda no_nulls=False: {
            "name": "DCO-1",
            "modified": "m",
            "customer": "C",
            "dxf_file": "BINARY",
            "password": "secret",
            "pieces": [{"width_cm": 10, "total_cost_usd": 5}],
        })
        order = SimpleNamespace(
            name="DCO-1",
            modified="m",
            cache_revision=3,
            copy_with_fieldlevel_read_permissions=lambda: projected,
        )
        with patch.object(cache, "_can_view_costs", return_value=False), patch.object(
            cache, "_form_context", return_value=({"docinfo": {"comments": [{"content": "note"}]}, "link_titles": {"Customer::C": "Customer"}}, {"activities": True, "link_titles": True})
        ), patch.object(
            cache, "_collect_resources", return_value=(
                {"notes": {"order": "DCO-1", "counts": {"order": 2}}},
                {"notes": True, "plan_workspace": False, "costs": "not_permitted", "lifecycle": False, "stage_context": False, "operational_files": False},
            )
        ):
            snapshot = cache._form_snapshot(order)

        self.assertEqual(snapshot["snapshot_schema_version"], 1)
        self.assertEqual(snapshot["document"]["customer"], "C")
        self.assertNotIn("dxf_file", snapshot["document"])
        self.assertNotIn("password", snapshot["document"])
        self.assertNotIn("total_cost_usd", snapshot["document"]["pieces"][0])
        self.assertEqual(snapshot["resources"]["notes"]["counts"]["order"], 2)
        self.assertEqual(snapshot["completeness"]["document"], True)
        self.assertEqual(snapshot["completeness"]["costs"], "not_permitted")

    def test_form_open_validation_reports_version_and_permission_changes(self):
        order = SimpleNamespace(modified="new", cache_revision=9)
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache, "_authorized", return_value=order
        ), patch.object(cache, "_permission_fingerprint", return_value="new-fp"):
            version = cache.validate_order_cache_open("DCO-1", "old", 8, "old-fp", 5)
            permission = cache.validate_order_cache_open("DCO-1", "new", 9, "old-fp", 5)

        self.assertEqual(version["status"], "version_mismatch")
        self.assertEqual(permission["status"], "permission_changed")

    def test_form_open_validation_rejects_invalid_cache_revision_structurally(self):
        order = SimpleNamespace(modified="same", cache_revision=9)
        with patch.object(cache, "_read_availability", return_value="available"), patch.object(
            cache, "_authorized", return_value=order
        ):
            result = cache.validate_order_cache_open("DCO-1", "same", "not-a-number", "fp", 5)

        self.assertEqual(result["status"], "version_mismatch")
        self.assertEqual(result["reason"], "invalid_cache_revision")
