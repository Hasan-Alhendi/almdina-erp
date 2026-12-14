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
            "pieces": [{"width_cm": 10, "edge_cost_usd": 2}],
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
        self.assertEqual(result["_cache_projection_version"], 2)


    def test_version_check_groups_unchanged_changed_and_unavailable(self):
        rows = [
            SimpleNamespace(name="DCO-1", modified="2026-12-14 10:00:00.000001"),
            SimpleNamespace(name="DCO-2", modified="2026-12-14 10:00:00.000003"),
        ]
        with patch.object(cache.frappe, "get_list", return_value=rows), patch.object(
            cache, "_permission_fingerprint", return_value="fp"
        ):
            result = cache.check_order_cache_versions(
                [
                    {"name": "DCO-1", "modified": "2026-12-14 10:00:00.000001"},
                    {"name": "DCO-2", "modified": "2026-12-14 10:00:00.000002"},
                    {"name": "DCO-3", "modified": "2026-12-14 10:00:00.000001"},
                ]
            )

        self.assertEqual(result["unchanged"], ["DCO-1"])
        self.assertEqual(result["changed"], [{"name": "DCO-2", "modified": "2026-12-14 10:00:00.000003"}])
        self.assertEqual(result["unavailable"], ["DCO-3"])


    def test_candidates_are_permission_filtered_by_native_get_list(self):
        rows = [SimpleNamespace(name="DCO-1", modified="m", status="Draft", order_date="d", customer="C")]
        with patch.object(cache.frappe, "get_list", return_value=rows) as get_list, patch.object(
            cache, "_permission_fingerprint", return_value="fp"
        ):
            result = cache.get_order_cache_candidates(1000)

        get_list.assert_called_once()
        self.assertEqual(result, [{"name": "DCO-1", "modified": "m", "status": "Draft", "order_date": "d", "customer": "C", "permission_fingerprint": "fp", "projection_version": 2}])
