(() => {
    "use strict";

    if (window.AlmdinaPlanWorkspaceAPI) return;

    const INSPECTOR = "almdina_erp.almdina_erp.services.masar_inspector.";
    const READ_METHOD =
        "almdina_erp.almdina_erp.services.cutting_plan_workspace_query_service.get_plan_workspace_snapshot";
    const SAVE_SETTINGS_METHOD =
        "almdina_erp.almdina_erp.services.plan_settings_edit_service.save_plan_settings";
    const RECALCULATE_METHOD =
        "almdina_erp.almdina_erp.services.order_plan_permission_service.recalculate_order";
    const PREVIEW_METHOD =
        "almdina_erp.almdina_erp.services.cutting_plan_preview_service.preview_cutting_plan";
    const COMMIT_PREVIEW_METHOD =
        "almdina_erp.almdina_erp.services.cutting_plan_preview_service.commit_cutting_plan_preview";
    const SELECT_CANDIDATE_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.select_cutting_plan_candidate";
    const CONTINUE_SEARCH_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.continue_cutting_plan_search";
    const SEARCH_STATUS_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.get_cutting_plan_search_status";
    const SEARCH_RESULT_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.get_cutting_plan_search_result";
    const SEARCH_RESTORE_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.restore_cutting_plan_preview";
    const SEARCH_ACK_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.acknowledge_cutting_plan_search_result";
    const SEARCH_CANCEL_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.cancel_cutting_plan_search";
    const DISCARD_PREVIEW_METHOD = "almdina_erp.almdina_erp.services.cutting_plan_preview_service.discard_cutting_plan_preview";
    const APPROVE_METHOD =
        "almdina_erp.almdina_erp.services.drawing_approval_service.approve_production_dxf";
    const CANCEL_APPROVAL_METHOD =
        "almdina_erp.almdina_erp.services.drawing_approval_service.cancel_production_plan_approval";
    const SAVE_OFFCUT_ASSIGNMENTS_METHOD =
        "almdina_erp.almdina_erp.services.offcut_service.set_offcut_execution_owner";

    const FREEZE_SAVE_SETTINGS = "Saving cutting plan settings...";
    const FREEZE_RECALCULATE = "Recalculating the cutting plan...";
    const FREEZE_BOOTSTRAP = "Creating the first cutting plan...";
    const FREEZE_PREVIEW = "Previewing the plan with these settings...";
    const FREEZE_COMMIT = "Saving the selected cutting plan...";
    const FREEZE_APPROVE = "Approving the cutting plan...";
    const FREEZE_CANCEL_APPROVAL = "Cancelling the cutting plan approval...";
    const FREEZE_OFFCUT = "Saving the offcut classification...";

    function translateCopy(message) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") return locale.translate(message);
        if (typeof __ === "function") return __(message);
        return String(message == null ? "" : message);
    }

    function bindDisconnectAbort(xhr) {
        if (!xhr || typeof xhr.abort !== "function" || typeof window.addEventListener !== "function") {
            return () => {};
        }
        const onOffline = () => {
            try { xhr.abort(); } catch (_) { /* Frappe cleanup owns unfreeze */ }
        };
        window.addEventListener("offline", onOffline);
        return () => {
            if (typeof window.removeEventListener === "function") {
                window.removeEventListener("offline", onOffline);
            }
        };
    }

    async function call(method, args, options = {}) {
        let releaseAbort = () => {};
        try {
            const xhr = frappe.call({
                method,
                args,
                freeze: Boolean(options.freeze),
                freeze_message: options.freezeMessage || undefined,
                silent: Boolean(options.silent),
            });
            if (options.abortOnDisconnect) releaseAbort = bindDisconnectAbort(xhr);
            const response = await xhr;
            return response && response.message !== undefined ? response.message : null;
        } finally {
            releaseAbort();
        }
    }

    async function downloadEvidence(args) {
        const response = await fetch("/api/method/" + INSPECTOR + "download", {
            method: "POST", headers: {"X-Frappe-CSRF-Token": frappe.csrf_token},
            body: new URLSearchParams(args),
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("application/zip")) {
            frappe.msgprint(__("Evidence unavailable or expired"));
            return;
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = "masar-" + args.run_id + ".zip";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    function load(orderName) {
        const network = () => call(READ_METHOD, { order_name: orderName });
        const reader = window.almdina && window.almdina.dcoCache && window.almdina.dcoCache.formOpen;
        if (!reader || typeof reader.readResource !== "function") return network();
        return reader.readResource({
            key: "plan_workspace",
            orderName,
            formView: true,
            load: network,
            present: (data) => data,
            store: (server) => server,
        });
    }

    function edgeDeductionArg(values) {
        if (!Object.prototype.hasOwnProperty.call(values, "deduct_edge_thickness")) return undefined;
        const value = values.deduct_edge_thickness;
        if (value === false || value === 0 || value === "0" || String(value).toLowerCase() === "false") return 0;
        return 1;
    }

    function settingsArgs(orderName, settings) {
        const values = settings || {};
        const args = {
            order_name: orderName,
            packing_mode: values.packing_mode,
            cutting_machine_type: values.cutting_machine_type,
            kerf_mm: values.kerf_mm,
            trim_margin_mm: values.trim_margin_mm,
            optimization_time_limit_sec: values.optimization_time_limit_sec,
        };
        const deduct = edgeDeductionArg(values);
        if (deduct !== undefined) args.deduct_edge_thickness = deduct;
        [
            "liner_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
        ].forEach((fieldname) => {
            if (Object.prototype.hasOwnProperty.call(values, fieldname)) {
                args[fieldname] = values[fieldname];
            }
        });
        return args;
    }

    function saveSettings(orderName, settings) {
        const values = settings || {};
        const args = settingsArgs(orderName, settings);
        [
            "liner_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
        ].forEach((fieldname) => {
            const number = Number(values[fieldname]);
            if (Number.isFinite(number) && number > 0) args[fieldname] = number;
        });
        return call(
            SAVE_SETTINGS_METHOD,
            args,
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_SAVE_SETTINGS),
            }
        );
    }

    function recalculate(orderName, settings) {
        return call(
            RECALCULATE_METHOD,
            settingsArgs(orderName, settings),
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_RECALCULATE),
            }
        );
    }

    function bootstrapPlan(orderName, settings) {
        return call(
            RECALCULATE_METHOD,
            settingsArgs(orderName, settings),
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_BOOTSTRAP),
            }
        );
    }

    function preview(orderName, settings) {
        return call(
            PREVIEW_METHOD,
            settingsArgs(orderName, settings),
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_PREVIEW),
                silent: true,
            }
        );
    }

    function commitPreview(orderName, previewId, candidateId, toolSettings) {
        const args = {
            order_name: orderName,
            preview_id: previewId,
            candidate_id: candidateId,
        };
        // The server compares any submitted values with the trusted preview
        // session before consuming its token.
        const values = toolSettings || {};
        [
            "liner_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
        ].forEach((fieldname) => {
            const number = Number(values[fieldname]);
            if (Number.isFinite(number) && number > 0) args[fieldname] = number;
        });
        return call(
            COMMIT_PREVIEW_METHOD,
            args,
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_COMMIT),
            }
        );
    }

    function approve(orderName, source, planName = null) {
        const normalized = String(source || "").trim();
        let planSource = "System";
        if (normalized === "Custom") planSource = "Custom";
        else if (normalized === "BoardEditor" || normalized === "Board Editor") {
            planSource = "Board Editor";
        }
        const args = {
            order_name: orderName,
            plan_source: planSource,
        };
        const explicitPlan = String(planName || "").trim();
        if (explicitPlan) args.plan_name = explicitPlan;
        return call(
            APPROVE_METHOD,
            args,
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_APPROVE),
            }
        );
    }

    function cancelApproval(orderName) {
        return call(
            CANCEL_APPROVAL_METHOD,
            { order_name: orderName },
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_CANCEL_APPROVAL),
            }
        );
    }

    function saveOffcutAssignments(planName, assignments) {
        return call(
            SAVE_OFFCUT_ASSIGNMENTS_METHOD,
            {
                plan_name: planName,
                assignments: JSON.stringify(assignments || []),
            },
            {
                freeze: true,
                freezeMessage: translateCopy(FREEZE_OFFCUT),
                abortOnDisconnect: true,
            }
        );
    }

    window.AlmdinaPlanWorkspaceAPI = Object.freeze({
        inspectionAvailable: order_name => call(INSPECTOR + "available", {order_name}, {silent: true}),
        inspect: args => call(INSPECTOR + "run", args, {
            freeze: true, freezeMessage: __("Inspecting the cutting engine"),
        }),
        inspectView: args => call(INSPECTOR + "view", args),
        downloadEvidence,
        READ_METHOD,
        SAVE_SETTINGS_METHOD,
        RECALCULATE_METHOD,
        PREVIEW_METHOD,
        COMMIT_PREVIEW_METHOD,
        APPROVE_METHOD,
        CANCEL_APPROVAL_METHOD,
        SAVE_OFFCUT_ASSIGNMENTS_METHOD,
        load,
        saveSettings,
        recalculate,
        bootstrapPlan,
        preview,
        commitPreview,
        selectCandidate: (orderName, previewId, candidateId) => call(SELECT_CANDIDATE_METHOD, { order_name: orderName, preview_id: previewId, candidate_id: candidateId }),
        continueSearch: (orderName, previewId) => call(CONTINUE_SEARCH_METHOD, { order_name: orderName, preview_id: previewId }, { silent: true }),
        searchStatus: (orderName, previewId, jobId) => call(SEARCH_STATUS_METHOD, { order_name: orderName, preview_id: previewId, job_id: jobId }, { silent: true }),
        searchResult: (orderName, jobId) => call(SEARCH_RESULT_METHOD, { order_name: orderName, job_id: jobId }, { silent: true }),
        restorePreview: (orderName) => call(SEARCH_RESTORE_METHOD, { order_name: orderName }, { silent: true }),
        acknowledgeSearch: (orderName, jobId, previewId) => call(SEARCH_ACK_METHOD, { order_name: orderName, job_id: jobId, preview_id: previewId }, { silent: true }),
        cancelSearch: (orderName, previewId, jobId) => call(SEARCH_CANCEL_METHOD, { order_name: orderName, preview_id: previewId, job_id: jobId }, { silent: true }),
        discardPreview: (orderName, previewId) => call(DISCARD_PREVIEW_METHOD, { order_name: orderName, preview_id: previewId }),
        approve,
        cancelApproval,
        saveOffcutAssignments,
    });
})();
