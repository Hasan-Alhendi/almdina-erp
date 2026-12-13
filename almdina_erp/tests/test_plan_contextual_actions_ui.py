from __future__ import annotations

import json
import unittest
from pathlib import Path

from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    CANCELLED,
    CuttingPlanLifecycleError,
    cancel_approval_transition,
)


ROOT = Path(__file__).resolve().parents[1]
DCO = ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
CUTTING_PLAN_DOCTYPE = ROOT / "almdina_erp" / "doctype" / "cutting_plan" / "cutting_plan.py"
MANIFEST = ROOT / "frontend_assets.py"
REGISTRY = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_workspace_asset_registry.js"
CUTTING_PLAN = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
CONTEXT = CUTTING_PLAN / "door_cutting_order_plan_context_actions_ux.js"
TABS = CUTTING_PLAN / "door_cutting_order_plan_tabs_ux.js"
WORKSPACE_API = CUTTING_PLAN / "door_cutting_order_plan_workspace_api.js"
SETTINGS_SUMMARY = CUTTING_PLAN / "door_cutting_order_plan_settings_summary_ux.js"
SECURE_EXPORT = CUTTING_PLAN / "secure_dxf_export.js"
DXF_SERVICE = ROOT / "almdina_erp" / "services" / "dxf_export_service.py"
CANCEL_SERVICE = ROOT / "almdina_erp" / "services" / "cutting_plan_approval_cancellation_service.py"
APPROVAL_BOUNDARY = ROOT / "almdina_erp" / "services" / "drawing_approval_service.py"


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


class TestPlanContextualActionsUI(unittest.TestCase):
    def test_current_result_summary_is_removed_from_doctype(self) -> None:
        payload = json.loads(source(DCO))
        fieldnames = [field.get("fieldname") for field in payload["fields"]]

        self.assertNotIn("plan_result_section", payload["field_order"])
        self.assertNotIn("plan_controls_intro", payload["field_order"])
        self.assertNotIn("plan_result_section", fieldnames)
        self.assertNotIn("plan_controls_intro", fieldnames)

    def test_context_actions_load_before_tabs_and_live_between_tabs_and_plan(self) -> None:
        manifest = source(MANIFEST)
        registry = source(REGISTRY)
        tabs = source(TABS)
        context_asset = "door_cutting_order_plan_context_actions_ux.js"
        tabs_asset = "door_cutting_order_plan_tabs_ux.js"

        self.assertNotIn(context_asset, manifest)
        self.assertNotIn(tabs_asset, manifest)
        self.assertEqual(registry.count(context_asset), 1)
        self.assertEqual(registry.count(tabs_asset), 1)
        self.assertLess(registry.index(context_asset), registry.index(tabs_asset))
        self.assertIn('class="dco-plan-context-actions-host"', tabs)
        self.assertIn("renderContextActions(frm, wrapper)", tabs)
        self.assertLess(
            tabs.index("buildTabBar(frm, activeTab, tabs)"),
            tabs.index('class="dco-plan-context-actions-host"'),
        )
        self.assertLess(
            tabs.index('class="dco-plan-context-actions-host"'),
            tabs.index('class="dco-plan-tab-content"'),
        )

    def test_active_plan_owns_approval_replacement_and_document_tools(self) -> None:
        context = source(CONTEXT)

        for label in (
            "Approve the system plan",
            "Approve the uploaded plan",
            "Replace the approved plan with the system plan",
            "Replace the approved plan with the uploaded plan",
            "Cancel plan approval",
            "Upload a DXF plan",
            "Replace the uploaded plan",
            "Export DXF",
            "Download uploaded DXF",
            "Print",
        ):
            with self.subTest(label=label):
                self.assertIn(label, context)

        self.assertIn("frm.__almdina_active_plan_tab", context)
        self.assertIn("rowForTab(frm, tab", context)
        self.assertIn('String(row.status || "") === "Draft"', context)
        self.assertIn("controls.runApproval(frm)", context)
        self.assertIn("api.cancelApproval(frm.doc.name)", context)
        self.assertIn("tabs.printActivePlan(frm)", context)
        self.assertIn("export_order_dxf(frm.doc.name, activeTab(frm), {", context)
        # Historical rows explicitly request archives. Current-plan routing
        # revalidates on the server even when these workspace hints are stale.
        self.assertIn("const row = rowForTab(frm);", context)
        self.assertIn("archiveOnly: isHistoricalRow(frm, row)", context)
        self.assertIn("hasOriginalFile: hasOriginalDxfFile(row)", context)
        self.assertIn("originalIsManufacturingReady: originalIsManufacturingReady(row)", context)
        self.assertIn("preferOriginalUpload: preferOriginalUpload(frm, row)", context)
        self.assertIn("upload_production_dxf(frm)", context)
        self.assertIn("dco-plan-context-chip is-boards", context)
        self.assertIn("dco-plan-workspace-title-meta", context)
        self.assertIn("dco-plan-workspace-settings-slot", context)
        self.assertIn("dco-plan-workspace-meta-end", context)
        self.assertIn('data-role="coverage-meta"', context)
        self.assertIn('data-role="boards-meta"', context)
        self.assertIn("margin-inline-start:auto", context)
        self.assertIn("--alm-accent-soft", context)
        self.assertIn('const STYLE_ID = "dco-plan-context-actions-css-v7"', context)
        self.assertIn("dco-plan-context-actions-css-v6", context)
        self.assertIn('[data-theme="dark"] .dco-plan-context-chip.is-approved', context)
        self.assertIn("var(--alm-status-success-bg, rgba(34, 197, 94, 0.14))", context)
        self.assertIn('[data-theme="dark"] .dco-plan-context-chip.is-blocked', context)
        self.assertIn("var(--alm-warning-bg, rgba(245, 158, 11, 0.14))", context)
        self.assertIn("background:var(--alm-success-soft, #ecfdf3)", context)
        self.assertNotIn("min-width:190px", context)
        self.assertNotIn('${esc(__("هدر"))}', context)
        self.assertNotIn("metrics.method", context)
        self.assertIn("justify-content:center", context)
        self.assertIn("dco-plan-context-approve", context)
        self.assertIn("dco-plan-tool-btn", context)
        self.assertIn("syncWorkspaceMeta(frm, boardsChip, statusChip)", context)
        self.assertIn('<div class="dco-plan-context-tools">${inlineTools}</div>', context)
        self.assertNotIn("وضع تجربة الإعدادات", context)
        # Edit mode keeps eligible actions mounted; do not wipe the host.
        self.assertNotIn("if (editing) {\n            target.empty();", context)
        self.assertIn("printEligible", context)
        self.assertIn("boardEditorEligible", context)
        self.assertIn('data-almdina-plan-edit-suspended="1"', context)
        self.assertIn('data-almdina-context-tools="1"', context)
        self.assertIn('"almdina:plan-workspace-updated"', context)
        self.assertIn('"almdina:plan-selection-changed"', context)
        self.assertIn('"almdina:stage-context-ready"', context)
        self.assertIn("AlmdinaWorkspaceKeepPaint", context)

    def test_legacy_general_action_surface_is_edit_only(self) -> None:
        context = source(CONTEXT)

        self.assertIn("isEditing(frm) || (data && !hasSystemDraft)", context)
        self.assertIn(
            '[data-fieldname="plan_control_actions"] .dco-plan-document-actions',
            context,
        )
        self.assertIn(
            '[data-fieldname="plan_control_actions"] .dco-approve-cutting-plan',
            context,
        )
        self.assertIn(
            '[data-fieldname="plan_control_actions"]:has(.dco-plan-settings-editor)',
            context,
        )
        self.assertIn("almdina_edit_session_changed(frm) { refresh(frm); }", context)

    def test_optimizer_time_limit_has_operator_help(self) -> None:
        summary = source(SETTINGS_SUMMARY)
        self.assertIn("TIME_LIMIT_HELP", summary)
        self.assertIn("The maximum time the optimizer may spend searching for a better layout.", summary)
        self.assertIn('cursor:help', summary)
        self.assertIn('title=', summary)

    def test_settings_summary_does_not_reparent_the_shared_tab_toolbar(self) -> None:
        summary = source(SETTINGS_SUMMARY)

        self.assertNotIn("PLAN_TOOLBAR_SELECTOR", summary)
        self.assertIn("function attachPlanToolbar(frm, summary)", summary)
        self.assertIn("function restorePlanToolbar(frm)", summary)
        self.assertIn("restorePlanToolbar(frm);", summary)
        self.assertNotIn("header.appendChild(toolbar)", summary)
        self.assertNotIn('toolbar.getAttribute("data-editing")', summary)
        self.assertIn("function attachPlanToolbar(frm, summary) {\n        return true;", summary)

    def test_dxf_export_is_explicitly_scoped_to_active_plan_source(self) -> None:
        frontend = source(SECURE_EXPORT)
        backend = source(DXF_SERVICE)

        self.assertIn("function exportOrderDxf(orderName, planSource = null, options = null)", frontend)
        self.assertIn("args.plan_source = planSource", frontend)
        self.assertIn(
            "almdina_erp.almdina_erp.services.dxf_export_service.get_validated_dxf_plan",
            frontend,
        )
        self.assertIn(
            "almdina_erp.almdina_erp.services.dxf_export_service.download_uploaded_dxf",
            frontend,
        )
        self.assertIn("shouldDownloadOriginalUpload(planSource, options)", frontend)
        self.assertIn("def _saved_plan_for_source(order: Any, plan_source: str | None)", backend)
        self.assertIn("def download_uploaded_dxf(", backend)
        self.assertIn("source_type=SYSTEM, status=DRAFT", backend)
        self.assertIn("source_type=UPLOADED_DXF, status=DRAFT", backend)
        self.assertIn("or latest_plan(order.name, source_type=UPLOADED_DXF)", backend)
        self.assertIn("approved_plan_for_order(order)", backend)
        self.assertIn("plan_source: str | None = None", backend)

    def test_approval_cancellation_is_a_domain_command_not_a_ui_mutation(self) -> None:
        api = source(WORKSPACE_API)
        boundary = source(APPROVAL_BOUNDARY)
        service = source(CANCEL_SERVICE)
        context = source(CONTEXT)

        self.assertIn("CANCEL_APPROVAL_METHOD", api)
        self.assertIn("cancel_production_plan_approval", api)
        self.assertIn("def cancel_production_plan_approval", boundary)
        self.assertIn("cancel_approved_order_plan(order)", boundary)
        self.assertIn("Capability.APPROVE_DXF", service)
        self.assertIn("cancel_approval_transition", service)
        self.assertIn("_clear_order_approved_plan(order)", service)
        self.assertIn("cancelled_plan", service)
        self.assertIn('"approved_plan"', service)
        self.assertIn("create_geometry_preserving_draft", service)
        self.assertIn("draft_plan", service)
        self.assertIn("prefer_plan_tab", service)
        self.assertIn("repository.save_document(plan, allow_status_transition=True)", service)
        self.assertNotIn("الخطة المعتمدة لا تتبع هذا الطلب.", service)
        self.assertNotIn("frappe.db.set_value", context)
        self.assertIn(
            "A matching draft copy will be prepared for re-approval without recalculation",
            context,
        )
        self.assertIn("prefer_plan_tab", context)

    def test_domain_cancel_transition_preserves_immutable_history(self) -> None:
        self.assertEqual(cancel_approval_transition(APPROVED), (APPROVED, CANCELLED))
        for status in ("Draft", "Superseded", "Cancelled", ""):
            with self.subTest(status=status):
                with self.assertRaises(CuttingPlanLifecycleError):
                    cancel_approval_transition(status)

    def test_revision_lineage_survives_replacement_and_cancellation(self) -> None:
        doctype = source(CUTTING_PLAN_DOCTYPE)
        parent_guard = doctype.split("def _validate_revision_parent(self)", 1)[1].split(
            "\n    def _validate_working_settings", 1
        )[0]

        self.assertIn("IMMUTABLE_STATUSES = {APPROVED, SUPERSEDED, CANCELLED}", doctype)
        # Approved-revision cycle stays gated; Cancelled recovery and Board Editor
        # lineage are the only additional new-parent cases.
        self.assertIn("board_editor_copy = is_board_editor_source(self.source_type)", parent_guard)
        self.assertIn(
            "if self.is_new() and parent.status not in {APPROVED, CANCELLED}:",
            parent_guard,
        )
        self.assertIn(
            "if not self.is_new() and parent.status not in IMMUTABLE_STATUSES:",
            parent_guard,
        )
        self.assertIn("cint(self.revision) <= cint(parent.revision)", parent_guard)


if __name__ == "__main__":
    unittest.main()
