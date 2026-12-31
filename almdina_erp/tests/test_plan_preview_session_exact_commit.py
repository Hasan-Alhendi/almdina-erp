from __future__ import annotations

import ast
import csv
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "almdina_erp"
PUBLIC = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
REGISTRY = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)


class TestPlanPreviewSessionExactCommit(unittest.TestCase):
    def assert_arabic_message(self, message_id: str, expected_arabic: str) -> None:
        # Ensure the user-visible Arabic text is provided by the translation catalog,
        # not by hard-coded JS strings. Preserve copy while locale changes.
        with (ROOT / "translations" / "ar.csv").open(encoding="utf-8", newline="") as handle:
            translations = {row[0]: row[1] for row in csv.reader(handle) if len(row) >= 2}
        self.assertEqual(translations.get(message_id), expected_arabic)

    def test_application_preview_contract_is_framework_neutral(self) -> None:
        source = (
            APP / "application" / "cutting" / "plan_preview_session.py"
        ).read_text(encoding="utf-8")
        self.assertNotIn("import frappe", source)
        self.assertIn("CuttingPlanPreviewSession", source)
        self.assertIn("optimizer_settings_fingerprint", source)
        self.assertIn("input_fingerprint", source)
        self.assertIn("source_plan_modified", source)

    def test_preview_store_is_short_lived_and_single_use(self) -> None:
        source = (
            APP / "infrastructure" / "frappe" / "cutting_plan_preview_store.py"
        ).read_text(encoding="utf-8")
        self.assertIn("expires_in_sec=self.ttl_seconds", source)
        self.assertIn("def consume", source)
        consume = source[source.index("def consume"):source.index("def discard")]
        self.assertIn("get_value", consume)
        self.assertIn("delete_value", consume)
        self.assertLess(consume.index("get_value"), consume.index("delete_value"))

    def test_preview_calculates_without_persisting_and_commit_does_not_recalculate(self) -> None:
        path = APP / "services" / "cutting_plan_preview_service.py"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        functions = {
            node.name: node
            for node in tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        preview = ast.unparse(functions["preview_cutting_plan"])
        commit = ast.unparse(functions["commit_cutting_plan_preview"])

        builder = ast.unparse(functions["_build_session"])
        session_guard = ast.unparse(functions["_session"])
        response = ast.unparse(functions["_response"])
        calculation = ast.unparse(functions["_validated_candidates"])
        self.assertIn("_validated_candidates(order, source, settings", builder)
        self.assertIn("calculate_system_plan(order, preview_plan", calculation)
        self.assertNotIn("FrappeCuttingPlanPreviewStore", calculation)
        self.assertIn("_build_session(order, source_plan, settings)", preview)
        for body in (preview, builder, calculation, ast.unparse(functions["_system_draft"])):
            self.assertNotIn("save_document", body)
            self.assertNotIn(".insert(", body)
        self.assertNotIn("save_document", preview)
        self.assertNotIn(".save(", preview)
        self.assertNotIn(".insert(", preview)

        self.assertIn("apply_exact_system_preview", commit)
        self.assertLess(commit.index("_trusted_committed_tool_diameters"), commit.index("consume(token)"))
        self.assertLess(commit.index("_apply_committed_tool_diameters"), commit.index("apply_exact_system_preview"))
        self.assertIn("repository.save_document(plan)", commit)
        self.assertNotIn("calculate_system_plan", commit)
        self.assertNotIn("optimize_order_plan", commit)
        self.assertIn("session.source_plan_modified", session_guard)
        self.assertIn("session.user != frappe.session.user", session_guard)
        self.assertIn("result['committed_preview_id'] = token", commit)
        self.assertIn("result['exact_preview_commit'] = True", commit)
        self.assertLess(commit.index("repository.save_document(plan)"),
                        commit.index("result['exact_preview_commit'] = True"))
        self.assertIn("source_plan_name=session.source_plan_name", response)
        self.assertIn("source_plan_revision=int(source.revision or 0)", response)
        self.assertIn("source_plan_modified=session.source_plan_modified", response)

    def test_exact_commit_recomputes_input_fingerprint_and_rejects_invalid_geometry(self) -> None:
        source = (
            APP
            / "infrastructure"
            / "frappe"
            / "cutting_plan_preview_commit.py"
        ).read_text(encoding="utf-8")
        self.assertIn("plan_input_fingerprint(order, plan)", source)
        self.assertIn("live_baseline != expected_input_fingerprint", source)
        self.assertIn('snapshot.get("generation_input_fingerprint") != live_fingerprint', source)
        self.assertIn("apply_calculation_outcome", source)
        self.assertIn('not validation.get("is_valid")', source)
        self.assertNotIn("_apply_snapshot", source)
        self.assertNotIn("calculate_system_plan", source)

    def test_transport_exposes_preview_and_commit_without_ui_logic(self) -> None:
        source = (PUBLIC / "door_cutting_order_plan_workspace_api.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("PREVIEW_METHOD", source)
        self.assertIn("COMMIT_PREVIEW_METHOD", source)
        self.assertIn("function preview(orderName, settings)", source)
        self.assertIn("function commitPreview(orderName, previewId, candidateId, toolSettings)", source)
        self.assertNotIn("querySelector", source)
        self.assertNotIn("fields_dict", source)

    def test_frontend_preview_state_is_separate_from_canonical_workspace(self) -> None:
        source = (PUBLIC / "door_cutting_order_plan_preview_session.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("__almdinaPlanPreviewSession", source)
        self.assertIn("almdina:plan-preview-updated", source)
        self.assertIn("api.preview(orderName", source)
        self.assertIn(
            "api.commitPreview(orderName, previewId, state.payload?.candidate_id, state.pendingToolSettings)",
            source,
        )
        self.assertIn("function isCommittable(frm)", source)
        self.assertIn('String(validation.status || "") === "Valid"', source)
        self.assertNotIn("AlmdinaWorkspaceStore", source)
        self.assertNotIn("refresh_plan_controls", source)

    def test_edit_controller_requires_valid_preview_and_invalidates_on_change(self) -> None:
        source = (PUBLIC / "door_cutting_order_plan_preview_edit_ux.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("owner.isCommittable(frm)", source)
        self.assertIn("button.disabled = !allowed", source)
        self.assertIn("owner.invalidate(frm)", source)
        self.assertIn("await owner.commit(frm, diameterUpdates)", source)
        self.assertIn("api.saveSettings", source)
        self.assertNotIn("legacy.saveEditing(frm)", source)
        message_id = "The current preview did not pass the engineering check. Try other settings, then recalculate."
        self.assertIn(message_id, source)
        self.assertIn("owner.isCommittable(frm)", source)
        self.assert_arabic_message(
            message_id,
            "المعاينة الحالية لم تنجح في التحقق الهندسي. جرّب إعدادات أخرى ثم أعد الحساب.",
        )
        self.assertNotIn("<style", source)
        self.assertNotIn("renderer.build", source)

    def test_presenter_owns_preview_and_stale_visuals_only(self) -> None:
        source = (PUBLIC / "door_cutting_order_plan_preview_presenter.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("function renderPersistedEditingState(frm, status)", source)
        self.assertIn("function renderPreviewPlan(frm, previewState, committable)", source)
        stale_title = "The previous preview is out of date"
        stale_message = (
            "You changed a setting after the last preview. The plan shown below is the saved plan; "
            "recalculate to see the new result."
        )
        invalid_label = "Preview cannot be saved"
        for message_id in (stale_title, stale_message, invalid_label):
            self.assertIn(message_id, source)
        self.assert_arabic_message(stale_title, "المعاينة السابقة أصبحت قديمة")
        self.assert_arabic_message(
            stale_message,
            "غيّرت أحد الإعدادات بعد آخر معاينة. الخطة المعروضة أدناه هي الخطة المحفوظة؛ أعد الحساب لرؤية النتيجة الجديدة.",
        )
        self.assert_arabic_message(invalid_label, "معاينة غير صالحة للحفظ")
        self.assertNotIn("frappe.call", source)
        self.assertNotIn("api.preview", source)
        self.assertNotIn("api.commitPreview", source)

    def test_plan_controls_are_the_single_preview_command_owner(self) -> None:
        controls = (PUBLIC / "door_cutting_order_plan_controls_ux.js").read_text(
            encoding="utf-8"
        )
        controller = (PUBLIC / "door_cutting_order_plan_preview_edit_ux.js").read_text(
            encoding="utf-8"
        )
        edit_session = (PUBLIC / "door_cutting_order_plan_edit_session_ux.js").read_text(
            encoding="utf-8"
        )

        self.assertIn("(firstPlan || workspaceEditing(frm))", controls)
        self.assertIn('typeof previews.preview === "function"', controls)
        self.assertNotIn('transport.bootstrapPlan', controls)
        self.assertNotIn('Create and save the first cutting plan and update the cost automatically', controls)
        self.assertNotIn("await transport.bootstrapPlan(frm.doc.name, settings)", controls)
        self.assertIn("await editor.startEditing(frm)", controls)
        self.assertIn('typeof previews.preview === "function"', controls)
        self.assertIn("await previews.preview(frm, settings)", controls)
        self.assertIn('"almdina:plan-preview-updated"', controls)
        self.assertNotIn("transport.recalculate(frm.doc.name, settings)", controls)
        self.assertNotIn(".dco-recalculate-plan", controller)
        self.assertNotIn("bindPreviewButton", controller)

        blocked = edit_session[
            edit_session.index("const BLOCKED_PLAN_ACTIONS"):
            edit_session.index("const ORIGINAL_DISABLED_ATTR")
        ]
        self.assertNotIn(".dco-recalculate-plan", blocked)
        self.assertIn(".dco-approve-cutting-plan", blocked)

    def test_preview_assets_load_at_the_correct_architecture_boundaries(self) -> None:
        manifest = (ROOT / "frontend_assets.py").read_text(encoding="utf-8")
        registry = REGISTRY.read_text(encoding="utf-8")
        api = "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_workspace_api.js"
        state = "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_workspace_state.js"
        preview = "door_cutting_order_plan_preview_session.js"
        edit = "door_cutting_order_plan_edit_session_ux.js"
        presenter = "door_cutting_order_plan_preview_presenter.js"
        preview_edit = "door_cutting_order_plan_preview_edit_ux.js"
        page = "public/js/door_cutting_order/core/door_cutting_order_page_edit_action_ux.js"

        self.assertLess(manifest.index(api), manifest.index(state))
        self.assertIn(page, manifest)
        # Count declarations in the Plan bundle, not subsequent references in
        # the lazy loader, which may load a registered dependent asset later.
        plan_assets = registry.split("readyGlobals: Object.freeze([", 1)[0]
        for asset in (preview, edit, presenter, preview_edit):
            self.assertNotIn(f'public/js/door_cutting_order/cutting_plan/{asset}', manifest)
            self.assertEqual(plan_assets.count(asset), 1)
        bundle = (ROOT / "public" / "js" / "door_cutting_order_plan_display.bundle.js").read_text(encoding="utf-8")
        bundle_imports = [
            line.split('"./door_cutting_order/cutting_plan/', 1)[1].rstrip('";')
            for line in bundle.splitlines()
            if line.startswith("import ")
        ]
        self.assertEqual(bundle_imports[-1], preview_edit)
        self.assertLess(bundle_imports.index(edit), bundle_imports.index(preview_edit))
        self.assertEqual(len(bundle_imports), len(set(bundle_imports)))
        self.assertIn('bundle: "door_cutting_order_plan_display.bundle.js"', registry)
        self.assertNotIn("requireAssets([previewEditAsset])", registry)
        self.assertIn('"AlmdinaPlanPreviewEditUX"', registry)
        self.assertIn("door_cutting_order_plan_preview_search_job.js", registry)
        self.assertLess(registry.index(preview), registry.index("door_cutting_order_plan_preview_search_job.js"))
        self.assertLess(registry.index(preview), registry.index(edit))
        self.assertLess(registry.index(edit), registry.index(presenter))
        self.assertLess(registry.index(presenter), registry.index(preview_edit))


if __name__ == "__main__":
    unittest.main()
