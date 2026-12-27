(() => {
    "use strict";

    const EDITABLE_ORDER_STATUSES = new Set(["Draft", "Pending Review", "Rejected"]);

    const DUPLICATED_ACTIONS = [
        ".dco-auto-pro-plan",
        ".dco-deep-plan",
        ".dco-optimal-plan",
        ".dco-algorithm-palette",
    ].join(",");

    const OPTIMIZER_FIELDS = [
        "packing_mode",
        "cutting_machine_type",
        "kerf_mm",
        "trim_margin_mm",
        "optimization_time_limit_sec",
    ];

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions) return false;
        if (frm && typeof permissions.canDocument === "function") {
            return Boolean(permissions.canDocument(frm, capability));
        }
        return typeof permissions.can === "function" && Boolean(permissions.can(capability));
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function stateOwner() {
        return window.AlmdinaPlanWorkspaceState || null;
    }

    function api() {
        return window.AlmdinaPlanWorkspaceAPI || null;
    }

    function previewOwner() {
        return window.AlmdinaPlanPreviewSession || null;
    }

    function workspaceSnapshot(frm) {
        const owner = stateOwner();
        return owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
    }

    function workspaceData(frm) {
        const state = workspaceSnapshot(frm);
        const keeper = window.AlmdinaWorkspaceKeepPaint;
        if (keeper && typeof keeper.presentationData === "function") {
            return keeper.presentationData(state);
        }
        return state && state.status === "ready" ? state.data : null;
    }

    function workspaceReady(frm) {
        return Boolean(workspaceData(frm));
    }

    function workspaceEditing(frm) {
        const state = workspaceSnapshot(frm);
        return Boolean(state && state.editing);
    }

    function plans(frm) {
        const data = workspaceData(frm);
        return (data && data.plans) || {};
    }

    function hasSystemDraft(frm) {
        const row = plans(frm).system_draft;
        const owner = stateOwner();
        return Boolean(row && (owner && typeof owner.isCurrentDraftRow === "function"
            ? owner.isCurrentDraftRow(row)
            : String(row.status || "") === "Draft"));
    }

    function activePlan(frm) {
        const owner = stateOwner();
        return owner && typeof owner.activePlan === "function"
            ? owner.activePlan(frm, "System")
            : null;
    }

    function activeSettings(frm) {
        const state = workspaceSnapshot(frm);
        if (state && state.editing && state.draft) return { ...state.draft };
        const row = activePlan(frm);
        if (row && row.settings) return { ...row.settings };
        const data = workspaceData(frm);
        return data && data.calculation_settings
            ? { ...data.calculation_settings }
            : null;
    }

    function approvedPlanName(frm) {
        const data = workspaceData(frm);
        return String((data && data.approved_plan) || "").trim();
    }

    function setTextIfChanged(target, value) {
        if (!target || !target.length) return;
        if (String(target.text() || "") !== String(value || "")) target.text(value);
    }

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        return String(message == null ? "" : message);
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const dir = document.documentElement && document.documentElement.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }

    function installStyles() {
        if (document.getElementById("dco-simple-plan-controls-css-v2")) return;
        const legacy = document.getElementById("dco-simple-plan-controls-css");
        if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);
        $("head").append(`
            <style id="dco-simple-plan-controls-css-v2">
                [data-fieldname="plan_control_actions"] .dco-plan-actions {
                    display:flex !important;align-items:center !important;justify-content:flex-start !important;
                    gap:8px !important;flex-wrap:wrap !important;
                }
                [data-fieldname="plan_control_actions"] .dco-plan-document-actions {
                    display:flex !important;align-items:center !important;gap:8px !important;flex-wrap:wrap !important;
                }
                [data-fieldname="plan_control_actions"] .dco-recalculate-plan,
                [data-fieldname="plan_control_actions"] .dco-approve-cutting-plan {
                    min-width:210px;min-height:40px !important;font-weight:850 !important;border-radius:10px !important;
                }
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan,
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan.btn,
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan.alm-btn-primary {
                    min-width:0 !important;
                    width:auto !important;
                    min-height:34px !important;
                    height:auto !important;
                    padding:6px 14px !important;
                    white-space:nowrap;
                    border-radius:var(--alm-radius-button, 10px) !important;
                    border:1px solid var(--alm-warning, #b45309) !important;
                    background:var(--alm-warning, #b45309) !important;
                    color:#fff !important;
                    box-shadow:none !important;
                    font-weight:var(--alm-font-weight-heavy, 800) !important;
                }
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan:hover:not(:disabled),
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan:focus-visible:not(:disabled) {
                    background:color-mix(in srgb, var(--alm-warning, #b45309) 88%, #000) !important;
                    border-color:color-mix(in srgb, var(--alm-warning, #b45309) 88%, #000) !important;
                    color:#fff !important;
                }
                [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan:disabled {
                    opacity:.58 !important;
                    color:#fff !important;
                }
                @media (max-width:560px) {
                    [data-fieldname="plan_control_actions"] .dco-plan-recalc-action-bar .dco-recalculate-plan {
                        width:100% !important;
                    }
                }
                [data-fieldname="plan_control_actions"] .dco-print-cutting-plan,
                [data-fieldname="plan_control_actions"] .dco-export-dxf,
                [data-fieldname="plan_control_actions"] .dco-upload-dxf-plan {
                    min-height:36px !important;border-radius:10px !important;font-weight:800 !important;
                }
                [data-fieldname="plan_control_actions"] .dco-plan-actions-title { margin-bottom:10px !important; }
                @media (max-width:560px) {
                    [data-fieldname="plan_control_actions"] .dco-recalculate-plan,
                    [data-fieldname="plan_control_actions"] .dco-approve-cutting-plan,
                    [data-fieldname="plan_control_actions"] .dco-print-cutting-plan,
                    [data-fieldname="plan_control_actions"] .dco-export-dxf,
                    [data-fieldname="plan_control_actions"] .dco-upload-dxf-plan { width:100%;min-width:0; }
                }
                [data-theme="dark"] .dco-plan-approve-confirm .modal-footer .es-button[data-variant="solid"] {
                    background: var(--alm-control-surface, #262626);
                    color: var(--alm-list-header-ink, #e5e5e5);
                    border-color: transparent;
                }
                @media (hover: hover) {
                    [data-theme="dark"] .dco-plan-approve-confirm .modal-footer .es-button[data-variant="solid"]:hover {
                        background: var(--alm-nav-hover, #2a2a2a);
                        color: var(--alm-list-header-ink, #e5e5e5);
                    }
                }
                [data-theme="dark"] .dco-plan-approve-confirm .modal-footer .es-button[data-variant="solid"]:active,
                [data-theme="dark"] .dco-plan-approve-confirm .modal-footer .es-button[data-variant="solid"]:focus-visible {
                    background: var(--alm-control-surface, #262626);
                    color: var(--alm-list-header-ink, #e5e5e5);
                    outline: var(--focus-default);
                    outline-offset: 0;
                }
            </style>
        `);
    }

    function applyOptimizerFieldAccess(frm) {
        OPTIMIZER_FIELDS.forEach((fieldname) => {
            const field = frm.fields_dict && frm.fields_dict[fieldname];
            if (!field || !field.df) return;
            if (Number(field.df.read_only || 0) !== 1) {
                frm.set_df_property(fieldname, "read_only", 1);
            }
        });
    }

    function isCurrentAssignee(frm) {
        if (!frm || !frm.doc) return false;
        if (!frm.doc.current_production_stage) {
            if (String(frm.doc.status || "Draft").trim() === "Draft") return true;
            return !String(frm.doc.production_path || "").trim();
        }
        const stage = frm.__almdina_stage_context || {};
        if (stage.actor_can_operate_current_stage !== undefined) {
            return Boolean(stage.actor_can_operate_current_stage);
        }
        if (stage.actor_is_current_assignee !== undefined) {
            return Boolean(stage.actor_is_current_assignee);
        }
        return Boolean(frm.__almdina_actor_holds_stage_role);
    }

    function canMutateCurrentStage(frm) {
        return isCurrentAssignee(frm);
    }

    function isPlanningStage(frm) {
        if (!frm || !frm.doc) return false;
        if (String(frm.doc.status || "").trim() === "At Drawing") return true;
        const context = frm.__almdina_stage_context || {};
        const stageType = String(
            frm.__almdina_stage_type || context.active_stage_type || ""
        ).trim();
        const routeStages = Array.isArray(context.route_stages) ? context.route_stages : [];
        return routeStages.some((stage) => (
            String(stage.stage_type || "").trim() === stageType
            && Boolean(stage.is_planning_stage)
        ));
    }

    function canTuneCuttingAlgorithm(frm) {
        if (!frm || frm.is_new()) return false;
        if (Number(frm.doc.docstatus || 0) !== 0) return false;
        if (String(frm.doc.revision_state || "Current") === "Superseded") return false;
        if (!workspaceReady(frm)) return false;

        const approved = approvedPlanName(frm);
        if (approved && isPlanningStage(frm)) return canMutateCurrentStage(frm);
        const status = String(frm.doc.status || "Draft").trim();
        if (approved && status === "Draft" && !String(frm.doc.current_production_stage || "").trim()) {
            return canMutateCurrentStage(frm);
        }
        if (approved) return false;
        if (!canMutateCurrentStage(frm)) return false;
        // An unapproved plan follows the server rule: the current assignee may
        // recalculate on the active stage. Approval outside planning stays blocked above.
        if (frm.doc.current_production_stage) return true;
        return EDITABLE_ORDER_STATUSES.has(frm.doc.status || "Draft");
    }

    function stageMutationBlockReason(frm) {
        if (!frm || !frm.doc) return "";
        if (!frm.doc.current_production_stage) {
            if (String(frm.doc.status || "Draft").trim() === "Draft") return "";
            return String(frm.doc.production_path || "").trim()
                ? "The order has left the active production stages and the cutting plan cannot be edited."
                : "";
        }
        const stage = frm.__almdina_stage_context || {};
        if (stage.actor_can_operate_current_stage === true) return "";
        if (stage.actor_can_operate_current_stage === undefined && stage.actor_is_current_assignee === true) return "";
        if (stage.active_stage_assigned_to) {
            return "You can only view the plan because the current stage is assigned to another user.";
        }
        return "Assign the current stage to a user before editing the cutting plan.";
    }

    function canCalculate(frm) {
        const previews = previewOwner();
        const transport = api();
        const firstPlan = !hasSystemDraft(frm);
        const canRun = Boolean(transport && previews && typeof previews.preview === "function");
        return Boolean(
            workspaceReady(frm)
            && (firstPlan || workspaceEditing(frm))
            && canTuneCuttingAlgorithm(frm)
            && can(frm, "recalculate_plan")
            && canRun
            && !(previews && typeof previews.isBusy === "function" && previews.isBusy(frm))
        );
    }

    function recalculationDisabledReason(frm) {
        if (frm.is_new()) return "Save the order before calculating the cutting plan.";
        if (!workspaceReady(frm)) return "Wait until the cutting plan finishes loading.";
        const firstPlan = !hasSystemDraft(frm);
        if (!firstPlan && !workspaceEditing(frm)) {
            return "Press “Edit” to try new settings, then recalculate to preview.";
        }
        const previews = previewOwner();
        if (previews && typeof previews.isBusy === "function" && previews.isBusy(frm)) {
            return "Wait until the current preview or save finishes.";
        }
        const approved = approvedPlanName(frm);
        const status = String(frm.doc.status || "Draft").trim();
        const preDispatchDraft = status === "Draft"
            && !String(frm.doc.current_production_stage || "").trim();
        if (approved && !isPlanningStage(frm) && !preDispatchDraft) {
            return "The approved plan cannot be recalculated outside the planning stage.";
        }
        if (!can(frm, "recalculate_plan")) return "You need the “Recalculate plan” permission to run the engine.";
        const stageReason = stageMutationBlockReason(frm);
        if (stageReason) return stageReason;
        return "";
    }

    async function preparePlanInputs(frm) {
        const compatibility = window.AlmdinaTextBoardPlanUX;
        if (compatibility && typeof compatibility.preparePlanInputs === "function") {
            return Boolean(await compatibility.preparePlanInputs(frm));
        }
        const boardUX = window.AlmdinaBoardTextUX;
        if (boardUX && typeof boardUX.syncInputs === "function") await boardUX.syncInputs(frm);
        if (!boardUX || !boardUX.canCalculatePlan(frm)) {
            frappe.msgprint(translate("Enter the board item, its dimensions, and at least one valid measurement before calculating the cutting plan."));
            return false;
        }
        return true;
    }

    async function persistPendingOrderInputs(frm) {
        const fastSave = window.AlmdinaFastSaveUX;
        if (fastSave && typeof fastSave.persistPendingOrderInputs === "function") {
            return Boolean(await fastSave.persistPendingOrderInputs(frm));
        }
        if (frm && frm.is_dirty && frm.is_dirty()) {
            frappe.msgprint(translate("Could not persist the measurement changes before calculating the cutting plan. Reload the page and try again."));
            return false;
        }
        return true;
    }

    async function ensureWorkspaceLoaded(frm) {
        const owner = stateOwner();
        if (!owner || typeof owner.load !== "function") return null;
        if (workspaceReady(frm)) return workspaceSnapshot(frm);
        return owner.load(frm);
    }

    async function refreshWorkspaceOwners(frm) {
        const planOwner = stateOwner();
        if (planOwner && typeof planOwner.load === "function") {
            await planOwner.load(frm, { force: true });
        }
        const costOwner = window.AlmdinaCostWorkspaceState;
        if (costOwner && typeof costOwner.load === "function" && costOwner.canView(frm)) {
            await costOwner.load(frm, { force: true });
        }
        const adapter = window.AlmdinaPlanWorkspacePresenterAdapter;
        if (adapter && typeof adapter.project === "function") adapter.project(frm);
    }

    async function runRecalculation(frm) {
        if (frm.__almdinaRecalculateInflight) {
            frappe.msgprint(translate("Wait until the current preview or save finishes."));
            return false;
        }
        frm.__almdinaRecalculateInflight = true;
        let ok = false;
        try {
            ok = await runRecalculationNow(frm);
            return ok;
        } finally {
            frm.__almdinaRecalculateInflight = false;
            const dialog = window.AlmdinaPlanSettingsDialogUX;
            if (dialog && typeof dialog.noteRecalculation === "function") {
                dialog.noteRecalculation(frm, ok);
            }
        }
    }

    async function runRecalculationNow(frm) {
        await ensureWorkspaceLoaded(frm);
        if (!canCalculate(frm)) {
            const reason = recalculationDisabledReason(frm);
            frappe.msgprint(reason ? translate(reason) : reason);
            return false;
        }

        const previews = previewOwner();
        const transport = api();
        if (!transport) {
            frappe.msgprint(translate("Could not prepare the cutting plan service. Reload the page and try again."));
            return false;
        }
        if (!(await preparePlanInputs(frm))) return false;
        if (!(await persistPendingOrderInputs(frm))) return false;

        try {
            const firstPlan = !hasSystemDraft(frm);
            if (firstPlan && !workspaceEditing(frm)) {
                const editor = window.AlmdinaPlanEditSessionUX;
                if (!editor || typeof editor.startEditing !== "function") {
                    frappe.msgprint(translate("Could not prepare the cutting plan service. Reload the page and try again."));
                    return false;
                }
                if (!(await editor.startEditing(frm))) return false;
            }
            const settings = activeSettings(frm);
            if (!settings || !previews || typeof previews.preview !== "function") {
                frappe.msgprint(translate("Could not prepare the cutting plan service. Reload the page and try again."));
                return false;
            }
            const ok = await previews.preview(frm, settings);
            if (ok && !firstPlan) {
                frappe.show_alert({
                    message: translate("A new preview was created. Review it, then press “Save” to apply this change to the plan."),
                    indicator: "blue",
                }, 5);
            } else if (!ok) {
                const snapshot = typeof previews.snapshot === "function" ? previews.snapshot(frm) : null;
                const banner = snapshot && Array.isArray(snapshot.addonCutterRejections)
                    ? snapshot.addonCutterRejections
                    : [];
                const mounted = banner.length
                    && window.AlmdinaPlanPreviewPresenter?.syncAddonCutterBanner?.(frm) === true;
                if (banner.length && !mounted) {
                    const details = window.AlmdinaCuttingPlanRender?.addonCutterMessage?.(banner);
                    frappe.msgprint(details || translate(snapshot && snapshot.error));
                } else if (!banner.length && snapshot && snapshot.error) {
                    frappe.msgprint(translate(snapshot.error));
                }
            }
            return Boolean(ok);
        } catch (error) {
            console.error("Cutting plan calculation failed", error);
            const reported = previews && typeof previews.publicCalculationError === "function"
                ? previews.publicCalculationError(error)
                : (error && error.message) || "No manufacturing-valid cutting plan was found.";
            frappe.msgprint(translate(reported));
            return false;
        }
    }

    function rowHasPlan(row) {
        if (!row || !row.snapshot_json) return false;
        try {
            const plan = typeof row.snapshot_json === "object"
                ? row.snapshot_json
                : JSON.parse(row.snapshot_json);
            return Boolean(plan && Array.isArray(plan.sheets) && plan.sheets.length);
        } catch (error) {
            return false;
        }
    }

    function approvalSource(frm) {
        const available = plans(frm);
        const tab = String(frm.__almdina_active_plan_tab || "");
        if (tab === "Custom" && rowHasPlan(available.uploaded_draft)) {
            return "Custom";
        }
        if (tab === "BoardEditor" && rowHasPlan(available.board_editor_draft)) {
            return "BoardEditor";
        }
        return "System";
    }

    function approvalRow(frm, source) {
        const available = plans(frm);
        if (source === "Custom") return available.uploaded_draft;
        if (source === "BoardEditor") return available.board_editor_draft;
        return available.system_draft;
    }

    function approvalAllowed(frm, source) {
        const row = approvalRow(frm, source);
        return Boolean(
            workspaceReady(frm)
            && !workspaceEditing(frm)
            && can(frm, "approve_dxf")
            && !frm.is_new()
            && canMutateCurrentStage(frm)
            && rowHasPlan(row)
            && String(row.status || "") === "Draft"
            && !(row && row.can_approve === false)
            && !(row && row.manufacturing_blocked === true)
            && !(row && row.validation && row.validation.needs_recalculation)
            && !(row && row.settings_alignment && Array.isArray(row.settings_alignment.tool_mismatches)
                && row.settings_alignment.tool_mismatches.length)
        );
    }

    async function runApproval(frm) {
        await ensureWorkspaceLoaded(frm);
        const source = approvalSource(frm);
        if (!approvalAllowed(frm, source)) {
            const row = approvalRow(frm, source);
            if (workspaceEditing(frm)) {
                frappe.msgprint(translate("Save or cancel the plan settings edit before approval."));
            } else if (row && row.validation && row.validation.needs_recalculation) {
                const alignment = row.settings_alignment;
                const toolRows = alignment && Array.isArray(alignment.tool_mismatches)
                    ? alignment.tool_mismatches
                    : [];
                const trimMismatch = source === "Custom"
                    && row.validation
                    && row.validation.freshness_reason === "trim_margin_changed"
                    && alignment
                    && !toolRows.length;
                const toolMismatch = source === "Custom" && toolRows.length;
                const toolText = toolRows.map((item) => translate(
                    "{0}: the diameter at upload was {1} mm and the current diameter is {2} mm.",
                    [
                        translate(item.tool_label || item.kind || "tool"),
                        item.validated_mm == null ? translate("not set") : String(item.validated_mm),
                        item.current_mm == null ? translate("not set") : String(item.current_mm),
                    ]
                )).join(" ");
                frappe.msgprint(translate(
                    toolMismatch
                        ? "The cutting plan cannot be approved because machining tool settings changed after the DXF was validated. {0} Upload and validate the DXF again with the current tool settings, or restore the tool settings this plan was validated with."
                        : trimMismatch
                        ? "The trim margin changed. Current margin is {0} mm; this uploaded plan was validated with {1} mm. Upload a new DXF that matches the current margin before approval."
                        : source === "Custom"
                            ? "The order data changed. Upload a new DXF that matches the current measurements, then approve the plan."
                            : source === "BoardEditor"
                                ? "The order data changed. Re-apply the board-editor layout before approving the edited plan."
                                : "Recalculate the cutting plan and review the new result before approval.",
                    toolMismatch
                        ? [toolText]
                        : trimMismatch
                        ? [
                            String(alignment.manufacturing_trim_margin_mm),
                            String(alignment.validated_trim_margin_mm),
                        ]
                        : undefined
                ));
            } else if (!can(frm, "approve_dxf")) {
                frappe.msgprint(translate("You do not have permission to approve the cutting plan."));
            } else {
                const reason = stageMutationBlockReason(frm);
                frappe.msgprint(translate(reason || "There is no valid plan to approve in the current state."));
            }
            return false;
        }

        const sourceLabel = translate(
            source === "Custom"
                ? "Uploaded DXF plan"
                : source === "BoardEditor"
                    ? "Edited board-editor plan"
                    : "Current system plan"
        );
        const warning = translate(approvedPlanName(frm)
            ? "An approval already exists. Continuing will create a new approval and replace the current approved plan."
            : "This plan will be fixed as the final production copy.");
        const transport = api();
        if (!transport || typeof transport.approve !== "function") return false;

        const row = approvalRow(frm, source);
        const planName = String((row && row.name) || "").trim();
        return new Promise((resolve) => {
            const dialog = frappe.confirm(
                `${warning}<br><br><b>${sourceLabel}</b>`,
                async () => {
                    try {
                        const approved = await transport.approve(frm.doc.name, source, planName || null);
                        if (approved && approved.validation_error) {
                            frappe.msgprint({
                                title: approved.title || translate("Could not approve the cutting plan"),
                                indicator: "red",
                                message: String(approved.message || ""),
                            });
                            resolve(false);
                            return;
                        }
                        // Invalidate first so a keep-paint of the pre-approval
                        // workspace cannot short-circuit the forced reload, and
                        // only then select Approved — otherwise the loading paint
                        // renders “no approved plan” into the Approved tab.
                        const planOwner = stateOwner();
                        if (planOwner && typeof planOwner.invalidate === "function") {
                            planOwner.invalidate(frm, "cutting_plan_approved");
                        }
                        await refreshWorkspaceOwners(frm);
                        const afterSnap = planOwner && typeof planOwner.snapshot === "function"
                            ? planOwner.snapshot(frm)
                            : null;
                        const approvedName = String(
                            (afterSnap && afterSnap.data && afterSnap.data.approved_plan)
                            || planName
                            || ""
                        ).trim();
                        if (approvedName) {
                            frm.doc.approved_plan = approvedName;
                        }
                        frm.__almdina_active_plan_tab = "Approved";
                        const tabs = window.AlmdinaPlanTabsUX;
                        if (tabs && typeof tabs.renderDualTabs === "function") {
                            tabs.renderDualTabs(frm);
                        }
                        const context = documentContext();
                        if (context && typeof context.refreshStageContext === "function") {
                            await context.refreshStageContext(frm);
                        } else if (context && typeof context.ensureStageContext === "function") {
                            await context.ensureStageContext(frm, { force: true });
                        }
                        frm.__almdina_active_plan_tab = "Approved";
                        if (tabs && typeof tabs.renderDualTabs === "function") {
                            tabs.renderDualTabs(frm);
                        }
                        frappe.show_alert({ message: translate("The cutting plan was approved for production."), indicator: "green" }, 5);
                        resolve(true);
                    } catch (error) {
                        console.error("Cutting plan approval failed", error);
                        resolve(false);
                        throw error;
                    }
                },
                () => resolve(false)
            );
            if (dialog && dialog.$wrapper) dialog.$wrapper.addClass("dco-plan-approve-confirm");
        });
    }

    function bindRecalculationAction(frm, button) {
        if (!button || !button.length) return;
        const firstPlan = !hasSystemDraft(frm);
        const inPhoneDialog = Boolean(
            button.closest
            && button.closest(".dco-plan-settings-dialog").length
        );
        setTextIfChanged(
            button,
            translate(
                inPhoneDialog
                    ? "Recalculate the cutting plan"
                    : (firstPlan ? "Calculate the cutting plan" : "Recalculate with the current settings")
            )
        );
        const allowed = canCalculate(frm);
        if (button.prop("disabled") === allowed) button.prop("disabled", !allowed);
        button.attr("aria-disabled", allowed ? "false" : "true");
        button.attr(
            "title",
            translate(
                recalculationDisabledReason(frm)
                || "Create a temporary preview with these settings before saving the change"
            )
        );
    }

    function uiButton(options) {
        const ui = window.AlmdinaUi;
        if (!ui || typeof ui.button !== "function") {
            throw new Error("AlmdinaUi.button is required for DCO plan actions");
        }
        return $(ui.button(options));
    }

    function actionWrapper(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.plan_control_actions;
        return field && field.$wrapper && field.$wrapper.length ? field.$wrapper : null;
    }

    function formRoot$(frm) {
        const wrapper = frm && frm.wrapper;
        if (!wrapper) return null;
        const node = wrapper.nodeType ? wrapper : wrapper[0];
        if (!node) return null;
        return window.jQuery ? window.jQuery(node) : null;
    }

    function recalculateScope(frm, wrapper) {
        const root = formRoot$(frm);
        if (root && root.length) return root;
        return wrapper;
    }

    function bindRecalculateDelegation(frm, target) {
        if (!target || !target.length) return;
        const node = target.get(0);
        if (!node) return;
        node.__almdinaRecalculateFrm = frm;
        if (node.__almdinaRecalculateDelegated) return;
        node.__almdinaRecalculateDelegated = true;
        target.on("click.almdinaRecalculate", ".dco-recalculate-plan", (event) => {
            event.preventDefault();
            event.stopPropagation();
            const current = node.__almdinaRecalculateFrm || frm;
            if (current !== window.cur_frm) return;
            runRecalculation(current);
        });
    }

    function buttonHost(frm, wrapper) {
        if (workspaceEditing(frm)) {
            wrapper.find(".dco-plan-calculate-host").remove();
            // Prefer the editor chip toolbar slot. It may live in the workspace
            // settings slot outside plan_control_actions after the chip redesign.
            let slot = wrapper.find('[data-role="recalc"]').first();
            if (!slot.length) {
                const root = formRoot$(frm);
                if (root && root.length) {
                    slot = root.find(
                        ".dco-plan-workspace-settings-slot [data-role=\"recalc\"], .dco-plan-settings-editor [data-role=\"recalc\"]"
                    ).first();
                }
            }
            if (!slot.length && typeof document !== "undefined" && document.querySelector) {
                const parked = document.querySelector(".dco-plan-settings-dialog [data-role=\"recalc\"]");
                if (parked) slot = $(parked);
            }
            return slot.length ? slot : null;
        }
        if (hasSystemDraft(frm)) {
            wrapper.find(".dco-plan-calculate-host").remove();
            return false;
        }
        const actionSlot = wrapper.find('[data-role="stale-recalc-slot"]').first();
        let host = wrapper.find(".dco-plan-calculate-host").first();
        if (!host.length) {
            const markup = '<div class="dco-plan-calculate-host"></div>';
            if (actionSlot.length) {
                actionSlot.append(markup);
                host = actionSlot.children(".dco-plan-calculate-host").first();
            } else {
                wrapper.append(markup);
                host = wrapper.children(".dco-plan-calculate-host").first();
            }
            return host;
        }
        if (actionSlot.length) {
            const alreadyNested = actionSlot.find(".dco-plan-calculate-host").first();
            if (!alreadyNested.length || alreadyNested.get(0) !== host.get(0)) {
                actionSlot.append(host);
            }
        }
        return host;
    }

    function syncRecalculateButton(frm) {
        const wrapper = actionWrapper(frm);
        if (!wrapper || !workspaceReady(frm)) return;
        const scope = recalculateScope(frm, wrapper);
        bindRecalculateDelegation(frm, wrapper);
        bindRecalculateDelegation(frm, scope);
        if (typeof document !== "undefined" && document.querySelector) {
            const parked = document.querySelector(".dco-plan-settings-dialog");
            if (parked) bindRecalculateDelegation(frm, $(parked));
        }
        const host = buttonHost(frm, wrapper);
        if (host === false) {
            scope.find(".dco-recalculate-plan").remove();
            return;
        }
        if (!host) {
            const existing = scope.find(".dco-recalculate-plan").first();
            if (existing.length) bindRecalculationAction(frm, existing);
            return;
        }
        let button = host.children(".dco-recalculate-plan").first();
        if (!button.length) button = host.find(".dco-recalculate-plan").first();
        if (!button.length) {
            button = uiButton({
                label: "",
                variant: "primary",
                size: "btn-sm",
                className: "dco-recalculate-plan",
            });
            host.append(button);
        }
        scope.find(".dco-recalculate-plan").each((_, element) => {
            if (button.get(0) !== element) $(element).remove();
        });
        const inEditor = String(host.attr("data-role") || "") === "recalc";
        button.toggleClass("dco-plan-settings-editor__recalc-btn", inEditor);
        bindRecalculationAction(frm, button);
    }

    const inspectionAccess = new WeakMap();

    function openInspector(frm) {
        const name = frm.doc.name;
        const dialog = new frappe.ui.Dialog({
            title: __("MASAR Inspector"),
            size: "extra-large",
            fields: [
                {fieldname: "mode", fieldtype: "Select", label: __("Inspection mode"),
                    options: ["Summary", "Full Debug", "Focused Debug"].map((label, index) => ({
                        label: __(label), value: ["summary", "full", "focused"][index],
                    })), default: "summary"},
                {fieldname: "piece", fieldtype: "Data", label: __("Piece instance ID"),
                    depends_on: "eval:doc.mode=='focused'"},
                {fieldname: "output", fieldtype: "HTML"},
            ],
            primary_action_label: __("Run inspection"),
            primary_action: async ({mode, piece}) => {
                if (frm.doc.name !== name || frm.is_dirty() || !can(frm, "recalculate_plan")) return;
                if (mode === "focused" && !piece) {
                    frappe.msgprint(__("Enter a piece instance ID"));
                    return;
                }
                const primary = dialog.get_primary_btn().prop("disabled", true);
                const output = dialog.fields_dict.output.$wrapper.empty()[0];
                try {
                    const args = {order_name: name, mode, piece_instance_id: piece || ""};
                    const run = await api().inspect(args);
                    const request = {order_name: name, run_id: run.run_id};
                    const result = await api().inspectView(request);
                    if (frm.doc.name !== name || !dialog.is_visible) return;
                    const download = document.createElement("button");
                    download.className = "btn btn-default btn-sm";
                    download.textContent = __("Download evidence");
                    download.onclick = () => api().downloadEvidence(request);
                    const frame = document.createElement("iframe");
                    frame.setAttribute("sandbox", "allow-scripts");
                    frame.title = __("MASAR Inspector");
                    frame.style.cssText = "width:100%;height:65vh;border:0;margin-top:12px";
                    frame.srcdoc = result;
                    output.append(download, frame);
                } finally {
                    primary.prop("disabled", false);
                }
            },
        });
        dialog.show();
    }

    function syncInspector(frm, wrapper) {
        wrapper.find(".dco-masar-inspector").remove();
        if (!canTuneCuttingAlgorithm(frm) || !can(frm, "recalculate_plan") || !api()?.inspectionAvailable) return;
        const name = frm.doc.name;
        let access = inspectionAccess.get(frm);
        if (!access || access.name !== name) {
            access = {name, available: api().inspectionAvailable(name).catch(() => false)};
            inspectionAccess.set(frm, access);
        }
        access.available.then(enabled => {
            if (!enabled || frm.doc.name !== name || !canTuneCuttingAlgorithm(frm) || !can(frm, "recalculate_plan")
                || wrapper.find(".dco-masar-inspector").length) return;
            const button = uiButton({label: __("MASAR Inspector"), variant: "secondary",
                size: "btn-sm", className: "dco-masar-inspector"});
            button.on("click", () => openInspector(frm));
            wrapper.append(button);
        });
    }

    function simplifyActions(frm) {
        const wrapper = actionWrapper(frm);
        if (!wrapper || !workspaceReady(frm)) return;
        // Retired algorithm shortcuts must not reappear beside the one
        // current-settings recalculation action on a refreshed plan tab.
        const duplicated = wrapper.find(DUPLICATED_ACTIONS);
        duplicated.remove();
        syncRecalculateButton(frm);
        syncInspector(frm, wrapper);
    }

    function apply(frm) {
        installStyles();
        applyOptimizerFieldAccess(frm);
        simplifyActions(frm);
    }

    function refresh(frm) {
        const context = documentContext();
        const token = context && typeof context.capture === "function" ? context.capture(frm) : null;
        const run = () => {
            if (context && !context.isCurrent(frm, token)) return;
            apply(frm);
        };
        if (context && typeof context.ensureStageContext === "function") {
            context.ensureStageContext(frm).then(run);
            return;
        }
        run();
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { refresh(frm); },
        refresh(frm) { refresh(frm); },
        board_description(frm) { refresh(frm); },
        board_length_cm(frm) { refresh(frm); },
        board_width_cm(frm) { refresh(frm); },
        almdina_edit_session_changed(frm) { refresh(frm); },
        refresh_plan_controls(frm) { refresh(frm); },
    });

    [
        "almdina:permissions-updated",
        "almdina:stage-context-ready",
        "almdina:plan-workspace-updated",
        "almdina:plan-preview-updated",
    ].forEach((eventName) => {
        window.addEventListener(eventName, (event) => {
            const frm = eventName === "almdina:stage-context-ready"
                ? event.detail && event.detail.frm
                : window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order" && frm === window.cur_frm) refresh(frm);
        });
    });

    window.AlmdinaPlanControlsUX = Object.freeze({
        apply,
        applyOptimizerFieldAccess,
        canCalculate,
        recalculationDisabledReason,
        preparePlanInputs,
        persistPendingOrderInputs,
        runRecalculation,
        syncRecalculateButton,
        runApproval,
        refreshWorkspaceOwners,
    });
})();
