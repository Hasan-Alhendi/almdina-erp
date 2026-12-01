from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CUTTING_PLAN = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan"
PLAN_CONTROLS = CUTTING_PLAN / "door_cutting_order_plan_controls_ux.js"
PLAN_EDIT_SESSION = CUTTING_PLAN / "door_cutting_order_plan_edit_session_ux.js"
FIELD_ACCESS = CUTTING_PLAN / "door_cutting_order_plan_field_access_adapter.js"
FAST_SAVE = CUTTING_PLAN / "door_cutting_order_fast_save_ux.js"
SECURE_DXF_UPLOAD = CUTTING_PLAN / "secure_dxf_upload.js"
ALMDINA_UI = ROOT / "public" / "js" / "almdina_ui.js"
PLAN_SETTINGS_SERVICE = ROOT / "almdina_erp" / "services" / "plan_settings_edit_service.py"
ORDER_PLAN_SERVICE = ROOT / "almdina_erp" / "services" / "order_plan_permission_service.py"
PLAN_COMMAND_SERVICE = ROOT / "almdina_erp" / "services" / "cutting_plan_command_service.py"
DOCUMENT_CONTEXT = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_document_context.js"
)
MANIFEST = ROOT / "frontend_assets.py"
REGISTRY = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _door_cutting_order_assets(manifest: str) -> str:
    return manifest.split('"Door Cutting Order": [', 1)[1].split(
        '],\n    "Edge Banding Type"', 1
    )[0]


def _plan_assets() -> str:
    registry = source(REGISTRY)
    return registry.split("plan: Object.freeze({", 1)[1].split(
        "cost: Object.freeze({", 1
    )[0]


def test_focused_plan_fields_use_frappe_native_df_status_without_document_write() -> None:
    controls = source(PLAN_CONTROLS)
    adapter = source(FIELD_ACCESS)

    for fieldname in (
        "packing_mode",
        "cutting_machine_type",
        "kerf_mm",
        "trim_margin_mm",
        "optimization_time_limit_sec",
    ):
        assert f'"{fieldname}"' in adapter
        assert f'"{fieldname}"' in controls

    assert "controls.applyOptimizerFieldAccess(frm)" in adapter
    assert "df.get_status = function almdinaFocusedPlanFieldStatus" in adapter
    assert 'STATUS_KEY = "__almdinaFocusedPlanStatus"' in adapter
    assert 'field.df[STATUS_KEY] = editingAllowed ? "Write" : "Read"' in adapter
    assert 'frm.set_df_property(fieldname, "read_only", desiredReadOnly)' in adapter
    assert 'this.hidden || this.hidden_due_to_dependency' in adapter
    assert "almdina_edit_session_changed(frm) { schedule(frm); }" in adapter
    assert "refresh_plan_controls(frm) { schedule(frm); }" in adapter

    assert "frm.perm" not in adapter
    assert "AlmdinaPermissions" not in adapter
    assert "user_roles" not in adapter
    assert "ignore_permissions" not in adapter


def test_designer_plan_edit_capability_is_not_replaced_by_current_stage_role() -> None:
    session = source(PLAN_EDIT_SESSION)
    service = source(PLAN_SETTINGS_SERVICE)
    context = source(DOCUMENT_CONTEXT)

    assert 'can(frm, "edit_optimizer_settings")' in session
    assert "function hasActiveProductionStage(frm)" in session
    assert "function hasActiveRoutedLifecycle(frm)" in session
    assert "if (hasProductionRoute(frm))" in session
    assert "return hasActiveRoutedLifecycle(frm);" in session
    assert '"At Drawing"' in session
    assert "context.canTuneCuttingAlgorithm(frm)" not in session

    assert "Capability.EDIT_OPTIMIZER_SETTINGS" in service
    assert "require_stage_operational_access" not in service
    assert "SHOP_FLOOR_ORDER_STATUSES" not in service
    assert "def _has_active_production_stage" in service
    assert 'getattr(doc, "current_production_stage", None)' in service
    assert "if _has_active_production_stage(doc):" in service
    assert "انتهى المسار الإنتاجي الحالي" in service

    assert "function canTuneCuttingAlgorithm" in context
    assert "canMutateCurrentStage(frm)" in context


def test_approved_plan_can_be_revised_at_planning_without_unlocking_later_stages() -> None:
    session = source(PLAN_EDIT_SESSION)
    controls = source(PLAN_CONTROLS)
    service = source(PLAN_SETTINGS_SERVICE)
    legacy_recalculation = source(ORDER_PLAN_SERVICE)
    recalculation = source(PLAN_COMMAND_SERVICE)

    assert "Number(frm.doc.docstatus || 0) !== 0" in session
    assert '(frm.doc.revision_state || "Current") === "Superseded"' in session
    assert "function isDrawingStage(frm)" in session
    assert "function approvedPlanName(frm)" in session
    assert 'state.status !== "ready" || !state.data' in session
    assert 'String(state.data.approved_plan || "").trim()' in session
    assert "if (approved === null) return false;" in session
    assert 'status === "Draft" && !hasActiveProductionStage(frm)' in session
    assert "if (approved && !isDrawingStage(frm)) return false;" in session
    assert 'String(frm.doc.approved_plan || "").trim()' not in session
    assert "DRAFT_LIKE.has(status)" in session

    assert 'getattr(doc, "docstatus", 0)' in service
    assert 'getattr(doc, "revision_state", "Current")' in service
    assert "is_order_at_drawing_stage(doc)" in service
    assert "and status != \"Draft\"" in service
    assert "خطة القص المعتمدة لا يمكن تعديل إعداداتها خارج مرحلة الرسم" in service

    # Browser controls resolve Planning from configurable route metadata rather
    # than hard-coding the Drawing stage name.
    assert "function approvedPlanName(frm)" in controls
    assert "const approved = approvedPlanName(frm);" in controls
    assert "if (approved && isPlanningStage(frm))" in controls
    assert "if (approved) return false;" in controls
    assert "isDrawingStage(frm)" not in controls
    # Authorization reads the workspace, never the compatibility field on DCO.
    # The successful approval response may update that field for native UI.
    approved_reader = controls.split("function approvedPlanName(frm)", 1)[1].split(
        "function setTextIfChanged", 1
    )[0]
    assert "data.approved_plan" in approved_reader
    assert "frm.doc.approved_plan" not in approved_reader
    assert controls.count("frm.doc.approved_plan") == controls.count("frm.doc.approved_plan = approvedName;")

    # Recalculation is capability + assignment scoped at the canonical command.
    assert "drawing_recalculation_allowed = user_can_recalculate_drawing_system_plan(order)" in recalculation
    assert 'getattr(order, "approved_plan", None) and not drawing_recalculation_allowed' in recalculation
    assert "require_stage_assignment_access(order)" in recalculation
    assert "require_stage_operational_access" not in recalculation
    assert "cutting_plan_command_service import" in legacy_recalculation
    assert "recalculate_order_plan(" in legacy_recalculation
    assert "ignore_permissions=True" not in legacy_recalculation


def test_plan_field_status_adapter_is_the_final_lazy_plan_runtime_owner() -> None:
    manifest = source(MANIFEST)
    dco_assets = _door_cutting_order_assets(manifest)
    plan_assets = _plan_assets()
    adapter = "door_cutting_order_plan_field_access_adapter.js"

    # P2 intentionally removes the focused field owner from first-open work.
    assert adapter not in dco_assets
    assert plan_assets.count(adapter) == 1

    # It remains the final Plan feature owner after all Plan edit/presentation
    # modules, so no later lazy layer can reopen protected native fields.
    for predecessor in (
        "door_cutting_order_plan_edit_session_ux.js",
        "door_cutting_order_plan_preview_edit_ux.js",
        "door_cutting_order_plan_settings_summary_ux.js",
    ):
        assert plan_assets.index(predecessor) < plan_assets.index(adapter)


def test_kerf_and_trim_follow_optimizer_command_not_order_save_checkpoint() -> None:
    fast_save = source(FAST_SAVE)

    assert "kerf_mm(frm) { markOptimizerPlanStale(frm); }" in fast_save
    assert "trim_margin_mm(frm) { markOptimizerPlanStale(frm); }" in fast_save
    assert "kerf_mm(frm) { markOrderInputPlanStale(frm); }" not in fast_save
    assert "trim_margin_mm(frm) { markOrderInputPlanStale(frm); }" not in fast_save
    assert "focused recalculation command" in fast_save


def test_secure_dxf_owner_is_private_unattached_and_form_scoped_before_plan_ui() -> None:
    uploader = source(SECURE_DXF_UPLOAD)
    manifest = source(MANIFEST)
    dco_assets = _door_cutting_order_assets(manifest)
    global_assets = manifest.split("app_include_js = [", 1)[1].split("]\n\ndoctype_js", 1)[0]
    plan_assets = _plan_assets()

    config = uploader.split(".fileUploader({", 1)[1].split(
        "on_success(file)", 1
    )[0]
    preset = source(ALMDINA_UI).split("securePrivate:", 1)[1].split("}),", 1)[0]
    assert 'preset: "securePrivate"' in config
    assert "make_attachments_public: false" in preset
    assert "allow_toggle_private: false" in preset
    assert "allow_multiple: false" in preset
    assert "disable_file_browser: true" in preset
    assert "allow_web_link: false" in preset
    assert "doctype:" not in config
    assert "docname:" not in config
    assert "fieldname:" not in config

    assert "__secureDxfUploadInstalled" in uploader
    assert "__uploadProductionDxfCore" in uploader
    assert 'frappe.almdina.__uploadProductionDxfCore = uploadProductionDxf' in uploader

    global_secure = "/assets/almdina_erp/js/door_cutting_order/cutting_plan/secure_dxf_upload.js"
    form_secure = "door_cutting_order/cutting_plan/secure_dxf_upload.js"
    plan_ui = "door_cutting_order_plan_ux.js"

    assert global_secure not in global_assets
    assert form_secure not in dco_assets
    assert plan_assets.count("secure_dxf_upload.js") == 1
    assert plan_assets.index("secure_dxf_upload.js") < plan_assets.index(plan_ui)
