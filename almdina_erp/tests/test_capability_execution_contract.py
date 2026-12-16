from __future__ import annotations

import unittest
from pathlib import Path

from almdina_erp.almdina_erp.domain.security.authorization import (
    CAPABILITY_CATALOG,
    Capability,
)


ROOT = Path(__file__).resolve().parents[1]
HOOKS = ROOT / "hooks.py"
PLAN_PERMISSION_SERVICE = (
    ROOT / "almdina_erp" / "services" / "order_plan_permission_service.py"
)
PLAN_COMMAND_SERVICE = (
    ROOT / "almdina_erp" / "services" / "cutting_plan_command_service.py"
)
PLAN_CONTROLS = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "cutting_plan"
    / "door_cutting_order_plan_controls_ux.js"
)
PLAN_CONTEXT_ACTIONS = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "cutting_plan"
    / "door_cutting_order_plan_context_actions_ux.js"
)
PLAN_WORKSPACE_API = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "cutting_plan"
    / "door_cutting_order_plan_workspace_api.js"
)
APPROVAL_SERVICE = ROOT / "almdina_erp" / "services" / "drawing_approval_service.py"
ACTION_GUARD = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_action_permission_guard.js"
)
SPECIAL_SHAPE_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "drawing"
    / "special_shape_facade.js"
)
DXF_SERVICE = ROOT / "almdina_erp" / "services" / "shop_floor_dxf_service.py"
DRAWING_POLICY = (
    ROOT / "almdina_erp" / "application" / "security" / "drawing_action_policy.py"
)


class TestCapabilityExecutionContract(unittest.TestCase):
    def test_catalog_contains_the_full_assignable_surface(self) -> None:
        declared = {
            value
            for name, value in vars(Capability).items()
            if name.isupper() and isinstance(value, str)
        }
        self.assertEqual(set(CAPABILITY_CATALOG), declared)
        self.assertIn(Capability.ASSIGN_USER_ROLES, CAPABILITY_CATALOG)
        for retired in (
            "assign_workforce_profile",
            "manage_users",
            "manage_factory_settings",
        ):
            self.assertNotIn(retired, CAPABILITY_CATALOG)

    def test_recalculation_is_overridden_by_explicit_capability_service(self) -> None:
        hooks = HOOKS.read_text(encoding="utf-8")
        facade = PLAN_PERMISSION_SERVICE.read_text(encoding="utf-8")
        service = PLAN_COMMAND_SERVICE.read_text(encoding="utf-8")

        self.assertIn(
            '"almdina_erp.almdina_erp.doctype.door_cutting_order.door_cutting_order.recalculate_order"',
            hooks,
        )
        self.assertIn(
            '"almdina_erp.almdina_erp.services.order_plan_permission_service.recalculate_order"',
            hooks,
        )

        # The public legacy method remains stable for compatibility, while
        # authorization and mutation ownership live in the canonical plan command.
        self.assertIn("cutting_plan_command_service import", facade)
        self.assertIn("recalculate_order_plan(", facade)
        self.assertNotIn("ignore_permissions=True", facade)
        self.assertNotIn("doc.save(", facade)

        self.assertIn("Capability.RECALCULATE_PLAN", service)
        self.assertIn("Capability.EDIT_OPTIMIZER_SETTINGS", service)
        self.assertIn("require_cutting_plan_capability", service)
        self.assertIn("for update", service)
        self.assertIn("assert_order_editable", service)
        self.assertIn("FrappeCuttingPlanCommandRepository", service)
        self.assertNotIn("order.save(", service)
        self.assertNotIn("ignore_permissions", service)

    def test_recalculation_response_never_exposes_internal_costs(self) -> None:
        facade = PLAN_PERMISSION_SERVICE.read_text(encoding="utf-8")
        service = PLAN_COMMAND_SERVICE.read_text(encoding="utf-8")
        plan_payload = service.split("def plan_payload", 1)[1].split(
            "\n\ndef current_uploaded_dxf_file", 1
        )[0]
        self.assertIn("def _recalculation_result", facade)
        self.assertIn("def plan_payload", service)
        for financial_field in (
            "mdf_cost_usd",
            "cutting_cost_usd",
            "edge_cost_usd",
            "total_cost_usd",
            "special_shape_cost_usd",
            "customer_quote_total_usd",
        ):
            with self.subTest(financial_field=financial_field):
                self.assertNotIn(financial_field, facade)
                self.assertNotIn(financial_field, plan_payload)

    def test_algorithm_preview_is_capability_only_and_never_persists(self) -> None:
        service = PLAN_PERMISSION_SERVICE.read_text(encoding="utf-8")
        preview = service.split("def simulate_optimizer_plan", 1)[1].split(
            "\n__all__", 1
        )[0]

        self.assertIn('check_permission("read")', preview)
        self.assertIn("Capability.EDIT_OPTIMIZER_SETTINGS", preview)
        self.assertIn("frappe.copy_doc(stored)", preview)
        self.assertIn("_calculate_cutting_plan", preview)
        self.assertNotIn("save(", preview)
        self.assertNotIn("db_set", preview)
        self.assertNotIn("require_stage_operational_access", preview)
        self.assertNotIn("assert_order_editable", preview)
        self.assertNotIn("approved_plan =", preview)

    def test_optimizer_and_special_drawings_are_guarded_on_every_save(self) -> None:
        hooks = HOOKS.read_text(encoding="utf-8")
        service = PLAN_PERMISSION_SERVICE.read_text(encoding="utf-8")

        self.assertIn('"Door Cutting Order": {', hooks)
        self.assertIn('"before_validate":', hooks)
        self.assertIn(
            '"almdina_erp.almdina_erp.services.order_plan_permission_service.enforce_plan_and_drawing_permissions"',
            hooks,
        )
        self.assertIn("Capability.EDIT_OPTIMIZER_SETTINGS", service)
        self.assertIn("Capability.EDIT_SPECIAL_DRAWING", service)
        self.assertIn("get_doc_before_save", service)
        self.assertIn('raw_status == "Documented"', service)

    def test_browser_plan_actions_do_not_depend_on_full_order_editability(self) -> None:
        source = ACTION_GUARD.read_text(encoding="utf-8")
        drawing_source = SPECIAL_SHAPE_UX.read_text(encoding="utf-8")
        controls = PLAN_CONTROLS.read_text(encoding="utf-8")
        plan_api = PLAN_WORKSPACE_API.read_text(encoding="utf-8")

        for capability in (
            "recalculate_plan",
            "edit_optimizer_settings",
            "print_measurements",
            "print_customer_invoice",
            "print_cutting_plan",
        ):
            with self.subTest(capability=capability):
                self.assertIn(f'"{capability}"', source)
        for capability in (
            "edit_special_drawing",
            "view_drawing_workspace",
        ):
            with self.subTest(capability=capability):
                self.assertIn(f'"{capability}"', drawing_source)
        self.assertNotIn("orderEditable", source)
        self.assertIn("planIsLocked", source)
        self.assertIn(
            "!locked && mayMutate && mayRecalculate && (!modeButton || mayEditOptimizer)",
            source,
        )
        # The workspace API retains the legacy recalculation route for compatible
        # callers, while the active browser action is preview-first. Controls own
        # policy and intent only; preview transport/state live behind the preview
        # session and no endpoint names leak into the UI module.
        self.assertIn("RECALCULATE_METHOD", plan_api)
        self.assertIn(
            '"almdina_erp.almdina_erp.services.order_plan_permission_service.recalculate_order"',
            plan_api,
        )
        self.assertIn("AlmdinaPlanWorkspaceAPI", controls)
        self.assertIn("AlmdinaPlanPreviewSession", controls)
        self.assertIn("await previews.preview(frm, settings, {", controls)
        self.assertIn(
            "recordSearchDetails: traceOptions?.orderName === frm.doc.name && traceOptions.enabled === true",
            controls,
        )
        self.assertNotIn("transport.recalculate(frm.doc.name, settings)", controls)
        self.assertNotIn("RECALCULATE_METHOD", controls)
        self.assertNotIn("order_plan_permission_service.recalculate_order", controls)
        self.assertNotIn(
            '"almdina_erp.almdina_erp.doctype.door_cutting_order.door_cutting_order.recalculate_order"',
            controls,
        )
        self.assertIn("__almdinaRecalculateDelegated", controls)
        self.assertIn('.on("click.almdinaRecalculate", ".dco-recalculate-plan"', controls)
        self.assertIn("syncRecalculateButton(frm)", controls)
        self.assertIn("setTextIfChanged", controls)
        self.assertNotIn("frm.save", controls)
        self.assertNotIn("frappe.call", controls)
        self.assertIn("secureInvoicePrint", source)
        self.assertIn("AlmdinaCustomerInvoiceToolbarUX", source)
        self.assertIn("protectUnifiedPrintApi", source)
        self.assertIn("protectPlanPrintApis", source)
        self.assertIn("requestAnimationFrame", source)
        self.assertIn("MutationObserver(scheduleObserverApply)", source)
        self.assertIn("observeFormRoot(frm)", source)
        self.assertNotIn("document.documentElement", source)

    def test_plan_approval_locks_and_rejects_stale_system_plan(self) -> None:
        boundary = APPROVAL_SERVICE.read_text(encoding="utf-8")
        command = PLAN_COMMAND_SERVICE.read_text(encoding="utf-8")
        controls = PLAN_CONTROLS.read_text(encoding="utf-8")
        context_actions = PLAN_CONTEXT_ACTIONS.read_text(encoding="utf-8")
        plan_api = PLAN_WORKSPACE_API.read_text(encoding="utf-8")
        approval_command = command.split("def approve_order_plan", 1)[1].split(
            "\n\ndef save_system_plan_settings", 1
        )[0]

        self.assertIn("Capability.APPROVE_DXF", boundary)
        self.assertIn("for update", boundary)
        self.assertIn("approve_order_plan", boundary)
        self.assertNotIn("cutting_plan_snapshot_service", boundary)
        self.assertIn("_assert_plan_ready_for_approval", command)
        self.assertNotIn("ensure_special_prices_approved", approval_command)
        self.assertIn("freshness_expected_fingerprint", command)
        self.assertIn("plan_needs_recalculation", command)
        self.assertNotIn("recalculate_system_plan", approval_command)
        self.assertNotIn("force_cutting_plan_recalculation", approval_command)
        self.assertIn('"Approve the uploaded plan"', context_actions)
        self.assertIn('"Approve the system plan"', context_actions)
        self.assertIn('"Approve the edited plan"', context_actions)
        self.assertIn('can(frm, "approve_dxf")', controls)
        self.assertIn('source === "BoardEditor"', controls)
        # Browser staleness comes from the Plan read model, not the DCO
        # compatibility projection. Server approval still revalidates under lock.
        self.assertIn("row.validation && row.validation.needs_recalculation", controls)
        self.assertNotIn("frm.doc.plan_needs_recalculation", controls)
        self.assertIn("APPROVE_METHOD", plan_api)
        self.assertIn(
            '"almdina_erp.almdina_erp.services.drawing_approval_service.approve_production_dxf"',
            plan_api,
        )
        self.assertIn("transport.approve(frm.doc.name, source, planName || null)", controls)
        self.assertNotIn("drawing_approval_service.approve_production_dxf", controls)

    def test_dxf_upload_and_replacement_are_separate_server_permissions(self) -> None:
        service = DXF_SERVICE.read_text(encoding="utf-8")
        policy = DRAWING_POLICY.read_text(encoding="utf-8")

        self.assertIn("required_upload_capability", service)
        self.assertIn("Capability.UPLOAD_DXF", policy)
        self.assertIn("Capability.REPLACE_DXF", policy)
        self.assertIn("_attach_validated_dxf_file", service)
        self.assertIn("current_uploaded_dxf_file", service)


if __name__ == "__main__":
    unittest.main()
