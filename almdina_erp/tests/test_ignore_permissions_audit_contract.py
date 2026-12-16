from __future__ import annotations

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
IGNORE_RE = re.compile(r"ignore_permissions\s*=\s*True")

# Production call sites reviewed during the Frappe-native permission cutover.
# SAFE — preceding service/command already enforced capability + document scope.
# MIGRATION — install/sync/metadata path not exposed as an end-user RPC grant.
# LEGACY_INACTIVE — boarded/retired product surfaces kept for migrate compatibility.
#
# Adding a new production ignore_permissions=True requires an entry here and a
# short justification in the PR. Do not delete bypasses automatically.
_REVIEWED_SITES: dict[str, str] = {
    "install.py": "MIGRATION",
    "almdina_erp/doctype/board_remnant/board_remnant.py": "LEGACY_INACTIVE",
    "almdina_erp/infrastructure/backups/history.py": "SAFE",  # Internal backup operation audit records, not a public insert endpoint.
    "almdina_erp/infrastructure/backups/restore_runner.py": "MIGRATION",  # Privileged background restore finalizer, not an HTTP request.
    "almdina_erp/infrastructure/frappe/board_editor_drawing_store.py": "SAFE",  # Private versioned drawings are persisted only after the service authorizes USE_BOARD_EDITOR on the order and source plan.
    "almdina_erp/infrastructure/frappe/board_editor_draft_store.py": "SAFE",  # Internal draft insert after service-level USE_BOARD_EDITOR and source-plan authorization; versioned draft key prevents duplication.
    "almdina_erp/infrastructure/frappe/board_editor_plan_create_adapter.py": "SAFE",  # Guarded create rollback; only its incomplete Draft Board Editor plan is deleted after status/source checks.
    "almdina_erp/infrastructure/frappe/canonical_permission_state_repository.py": "MIGRATION",
    "almdina_erp/infrastructure/frappe/cnc_operational_file_repository.py": "SAFE",  # Service checks parent order read and CNC capability before reading/writing guarded operational files and their internal catalogs.
    "almdina_erp/infrastructure/frappe/cutting_plan_activity_repository.py": "SAFE",  # Internal order-scoped automatic cancellation audit; Version insert only, same transaction.
    "almdina_erp/infrastructure/frappe/cutting_plan_surface_metadata.py": "SAFE",
    "almdina_erp/infrastructure/frappe/final_price_approval_gateway.py": "SAFE",  # Authorized price commands and same-transaction basis invalidation; guarded history flags.
    "almdina_erp/infrastructure/frappe/master_data_audit.py": "SAFE",
    "almdina_erp/infrastructure/frappe/native_app_navigation.py": "MIGRATION",  # Install/migrate only; deletes incomplete non-standard docks belonging to Almdina, not a user RPC.
    "almdina_erp/infrastructure/frappe/notes_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/order_cost_surface_metadata.py": "SAFE",
    "almdina_erp/infrastructure/frappe/order_status_metadata.py": "SAFE",
    "almdina_erp/infrastructure/frappe/permission_matrix_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/permission_type_sync.py": "MIGRATION",
    "almdina_erp/infrastructure/frappe/production_event_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/production_routing_management_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/production_stage_definition_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/production_stage_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/supporting_doctype_permission_repository.py": "SAFE",
    "almdina_erp/infrastructure/frappe/workforce_repository.py": "SAFE",
    "almdina_erp/services/archive_service.py": "SAFE",
    "almdina_erp/services/cost_permission_service.py": "SAFE",
    "almdina_erp/services/edge_banding_lookup_service.py": "SAFE",  # Authorized, locked order/piece override; narrow Version audit only after actual change.
    "almdina_erp/services/order_lifecycle_permission_service.py": "SAFE",
    "almdina_erp/services/order_lifecycle_service.py": "SAFE",
    "almdina_erp/services/order_revision_activation.py": "SAFE",
    "almdina_erp/services/order_revision_service.py": "SAFE",
    "almdina_erp/services/production_settings_service.py": "SAFE",
    "almdina_erp/services/production_stage_bootstrap_service.py": "SAFE",
    "almdina_erp/services/user_language_service.py": "SAFE",  # POST-only authenticated current-user language edit.

}


def _iter_production_python() -> list[Path]:
    skip_parts = {"tests", "__pycache__", "patches"}
    return sorted(
        path
        for path in ROOT.rglob("*.py")
        if not any(part in skip_parts for part in path.parts)
    )


class TestIgnorePermissionsAuditContract(unittest.TestCase):
    def test_production_ignore_permissions_sites_are_reviewed(self) -> None:
        found: set[str] = set()
        for path in _iter_production_python():
            if IGNORE_RE.search(path.read_text(encoding="utf-8")):
                found.add(path.relative_to(ROOT).as_posix())

        self.assertEqual(
            found,
            set(_REVIEWED_SITES),
            "ignore_permissions inventory drifted.\n"
            f"new={sorted(found - set(_REVIEWED_SITES))}\n"
            f"removed={sorted(set(_REVIEWED_SITES) - found)}",
        )
        self.assertTrue(set(_REVIEWED_SITES.values()) <= {"SAFE", "MIGRATION", "LEGACY_INACTIVE"})

    def test_native_navigation_bypass_stays_migration_scoped(self) -> None:
        source = (ROOT / "almdina_erp/infrastructure/frappe/native_app_navigation.py").read_text(encoding="utf-8")
        lifecycle = (ROOT / "lifecycle.py").read_text(encoding="utf-8")
        self.assertNotIn("@frappe.whitelist", source)
        self.assertIn('filters={"app": ALMDINA_APP, "standard": 0}', source)
        self.assertIn("if not dock_layer_has_primary_shell(name)", source)
        self.assertIn('frappe.delete_doc("Dock", name, force=True, ignore_permissions=True)', source)
        for hook in ("after_install", "after_migrate"):
            self.assertIn("_sync_native_navigation_metadata()", lifecycle.split(f"def {hook}()", 1)[1].split("\n\ndef ", 1)[0])

    def test_final_price_approval_bypass_stays_command_scoped(self) -> None:
        gateway = (
            ROOT / "almdina_erp" / "infrastructure" / "frappe"
            / "final_price_approval_gateway.py"
        ).read_text(encoding="utf-8")
        service = (
            ROOT / "almdina_erp" / "services" / "final_price_approval_service.py"
        ).read_text(encoding="utf-8")

        self.assertNotIn("@frappe.whitelist()", gateway)
        self.assertIn("document.flags.price_approval_action = True", gateway)
        self.assertIn("document.flags.allow_price_approval_invalidate = True", gateway)
        self.assertIn('order.check_permission("read")', service)
        self.assertIn("require_document_capability(", service)
        self.assertIn("require_cutting_plan_capability(", service)

    def test_permission_persistence_bypass_is_not_capability_authority(self) -> None:
        source = (
            ROOT
            / "almdina_erp"
            / "infrastructure"
            / "frappe"
            / "permission_matrix_repository.py"
        ).read_text(encoding="utf-8")
        self.assertIn("ignore_permissions=True", source)
        self.assertIn("CustomDocPermCapabilityReader", source)
        self.assertNotIn("CanonicalPermissionStateRepository", source)
        self.assertNotIn("has_permission(", source.split("def role_state(")[1].split("def role_states(")[0])


if __name__ == "__main__":
    unittest.main()
