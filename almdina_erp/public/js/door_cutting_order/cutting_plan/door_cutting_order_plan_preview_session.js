(() => {
    "use strict";

    if (window.AlmdinaPlanPreviewSession) return;

    const STATE_KEY = "__almdinaPlanPreviewSession";
    const SETTINGS = [
        "packing_mode", "cutting_machine_type", "kerf_mm", "trim_margin_mm",
        "optimization_time_limit_sec", "deduct_edge_thickness",
        "liner_tool_diameter_mm", "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ];
    const NUMERIC_SETTINGS = [
        "kerf_mm", "trim_margin_mm", "optimization_time_limit_sec",
        "liner_tool_diameter_mm", "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    ];

    function deductEdgeThicknessOn(value) {
        if (value === undefined || value === null || value === "") return true;
        return !(value === false || value === 0 || value === "0" || String(value).toLowerCase() === "false");
    }

    function settingEqual(key, left, right) {
        if (key === "deduct_edge_thickness") return deductEdgeThicknessOn(left) === deductEdgeThicknessOn(right);
        if (NUMERIC_SETTINGS.includes(key)) return Number(left) === Number(right);
        return String(left ?? "") === String(right ?? "");
    }

    function identity(frm) {
        const context = window.AlmdinaDocumentContext;
        return context && typeof context.formIdentity === "function"
            ? context.formIdentity(frm)
            : `${frm.doctype || frm.doc.doctype || ""}::${frm.doc.name || ""}`;
    }

    function ownsVisit(frm, token) {
        const context = window.AlmdinaDocumentContext;
        return context?.isCurrent?.(frm, token)
            ?? (context?.isSameDocument?.(frm, token) !== false);
    }

    function settingsSnapshot(settings) {
        const entries = SETTINGS
            .map((key) => [key, settings && settings[key]])
            .filter(([, value]) => value !== undefined);
        return Object.freeze(Object.fromEntries(entries));
    }

    function matchesSettings(payload, requested) {
        const actual = payload && payload.summary && payload.summary.settings;
        return Boolean(actual && SETTINGS.every(key => settingEqual(key, actual[key], requested && requested[key])));
    }

    function validPortfolio(payload) {
        if (!payload.candidates && !payload.preview_version) return true;
        const entries = payload.candidates;
        return Array.isArray(entries) && entries.length > 0 && entries.length <= 5
            && new Set(entries.map(c => c.candidate_id)).size === entries.length
            && entries.every(c => c.candidate_id && c.manufacturing_status === "Validated"
                && c.summary?.validation?.status === "Valid" && !c.summary.validation.needs_recalculation)
            && entries.some(c => c.candidate_id === payload.candidate_id)
            && payload.plan?.preview_candidate_id === payload.candidate_id;
    }

    function dropExpiry(state) {
        if (state.expiryTimer != null && window.clearTimeout) window.clearTimeout(state.expiryTimer);
        state.expiryTimer = null;
    }

    function armExpiry(frm, state) {
        dropExpiry(state);
        if (!state.expiresAt || !window.setTimeout) return;
        const token = state.previewId;
        state.expiryTimer = window.setTimeout(() => {
            if (frm[STATE_KEY] !== state || state.previewId !== token || !ownsVisit(frm, state.documentToken)) return;
            state.generation += 1;
            state.status = "stale";
            state.candidateBusy = false;
            state.previewId = null;
            state.payload = null;
            state.error = "The cutting plan preview expired. Create a new preview.";
            dispatch(frm);
        }, Math.max(0, state.expiresAt - Date.now()));
    }

    function exactCommitReceipt(result, state, orderName) {
        const payload = state.payload || {};
        return Boolean(result && typeof result === "object"
            && result.exact_preview_commit === true
            && result.committed_preview_id === state.previewId
            && (!payload.candidate_id || result.committed_candidate_id === payload.candidate_id)
            && (!payload.candidates?.find(c => c.candidate_id === payload.candidate_id)?.geometry_fingerprint
                || result.candidate_geometry_fingerprint === payload.candidates.find(c => c.candidate_id === payload.candidate_id).geometry_fingerprint)
            && result.name === orderName
            && (payload.is_first_system ? Boolean(result.cutting_plan) : result.cutting_plan === payload.source_plan_name)
            && Number.isInteger(Number(result.plan_revision))
            && Number(result.plan_revision) === Number(payload.source_plan_revision)
            && Number(result.plan_revision) > 0
            && result.plan_source_type === "System"
            && result.plan_status === "Draft"
            && SETTINGS.every(key => key === "deduct_edge_thickness"
                ? settingEqual(key, result[key], state.requestedSettings?.[key])
                : result[key] != null && settingEqual(key, result[key], state.requestedSettings?.[key])));
    }

    function canonicalJson(value) {
        if (Array.isArray(value)) return value.map(canonicalJson);
        if (value && typeof value === "object") {
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
        }
        return value;
    }

    async function reconcileCommittedPreview(api, state, orderName) {
        if (typeof api.load !== "function") return false;
        try {
            const data = await api.load(orderName);
            const row = data?.plans?.system_draft;
            const expected = state.payload;
            if (data?.order_name !== orderName || !row || !expected
                || (!expected.is_first_system && row.name !== expected.source_plan_name)
                || Number(row.revision) !== Number(expected.source_plan_revision)
                || !expected.source_plan_modified
                || !row.modified || String(row.modified) === String(expected.source_plan_modified)
                || row.source_type !== "System" || row.status !== "Draft"
                || row.validation?.status !== "Valid" || row.validation?.needs_recalculation) return false;
            const settings = row.settings || {};
            if (!SETTINGS.every(key => key === "deduct_edge_thickness"
                ? settingEqual(key, settings[key], state.requestedSettings[key])
                : key in settings && settingEqual(key, settings[key], state.requestedSettings[key]))) return false;
            const saved = typeof row.snapshot_json === "string"
                ? JSON.parse(row.snapshot_json) : row.snapshot_json;
            return Boolean(saved && JSON.stringify(canonicalJson(saved))
                === JSON.stringify(canonicalJson(expected.plan)));
        } catch (_error) {
            return false;
        }
    }

    function emptyState() {
        return {
            status: "idle",
            previewId: null,
            payload: null,
            error: null,
            addonCutterRejections: [],
            generation: 0,
            activeRequestGeneration: null,
            requestedSettings: null,
            identity: null,
            candidateBusy: false,
            expiresAt: null,
        };
    }

    function stateFor(frm) {
        if (!frm) return emptyState();
        if (!frm[STATE_KEY]) frm[STATE_KEY] = emptyState();
        const state = frm[STATE_KEY];
        const context = window.AlmdinaDocumentContext;
        if (state.identity && (context?.isSameDocument
            ? !context.isSameDocument(frm, state.documentToken || state.identity)
            : state.identity !== identity(frm))) {
            dropExpiry(state);
            frm[STATE_KEY] = { ...emptyState(), generation: state.generation + 1 };
        }
        return frm[STATE_KEY];
    }

    function snapshot(frm) {
        const state = stateFor(frm);
        return Object.freeze({
            status: state.status,
            previewId: state.previewId,
            payload: state.payload ? JSON.parse(JSON.stringify(state.payload)) : null,
            error: state.error,
            addonCutterRejections: Array.isArray(state.addonCutterRejections)
                ? state.addonCutterRejections.map(item => ({ ...item }))
                : [],
            candidateBusy: state.candidateBusy,
            requestedSettings: state.requestedSettings ? { ...state.requestedSettings } : null,
        });
    }

    function dispatch(frm) {
        // Preview is a separate transient state boundary. Do not trigger the
        // canonical Plan refresh hooks here: those would tear down the detached
        // settings editor on every keystroke/preview transition.
        window.dispatchEvent(new CustomEvent("almdina:plan-preview-updated", {
            detail: {
                orderName: frm && frm.doc ? frm.doc.name : null,
                preview: snapshot(frm),
            },
        }));
    }

    function reset(frm) {
        if (!frm) return;
        const previous = stateFor(frm);
        dropExpiry(previous);
        if (previous.previewId && window.AlmdinaPlanWorkspaceAPI?.discardPreview) {
            Promise.resolve(window.AlmdinaPlanWorkspaceAPI.discardPreview(frm.doc.name, previous.previewId)).catch(() => {});
        }
        frm[STATE_KEY] = { ...emptyState(), generation: previous.generation + 1 };
        dispatch(frm);
    }

    function invalidate(frm) {
        const state = stateFor(frm);
        if (state.status === "idle" || state.status === "stale" || state.status === "saving") return false;
        dropExpiry(state);
        state.generation += 1;
        state.candidateBusy = false;
        state.activeRequestGeneration = null;
        state.requestedSettings = null;
        state.status = "stale";
        state.previewId = null;
        state.payload = null;
        state.error = null;
        state.addonCutterRejections = [];
        dispatch(frm);
        return true;
    }

    function isBusy(frm) {
        const status = stateFor(frm).status;
        return status === "previewing" || status === "saving" || stateFor(frm).candidateBusy;
    }

    function isReady(frm) {
        const state = stateFor(frm);
        return Boolean(
            state.status === "ready"
            && state.previewId
            && (!state.expiresAt || Date.now() < state.expiresAt)
            && state.payload
            && state.payload.plan
            && state.identity === identity(frm)
            && ownsVisit(frm, state.documentToken)
        );
    }

    function isCommittable(frm) {
        const state = stateFor(frm);
        const validation = state.payload && state.payload.summary && state.payload.summary.validation;
        return Boolean(
            isReady(frm)
            && !state.candidateBusy
            && validation
            && String(validation.status || "") === "Valid"
            && !validation.needs_recalculation
        );
    }

    function previewPlan(frm) {
        return isReady(frm) ? stateFor(frm).payload.plan : null;
    }

    function displayedPreviewRow(frm) {
        const state = stateFor(frm);
        if (state.status !== "saving" && !isReady(frm)) return null;
        if (state.identity !== identity(frm) || !ownsVisit(frm, state.documentToken)
            || !state.payload || !state.payload.plan) return null;
        return previewRowData(state);
    }

    function previewRowData(state) {
        const payload = state.payload || {};
        const summary = payload.summary || {};
        return {
            name: `preview:${state.previewId}`,
            source_type: "System",
            snapshot_json: payload.plan || null,
            settings: { ...(summary.settings || {}) },
            engine: { ...(summary.engine || {}) },
            quality: { ...(summary.quality || {}) },
            totals: { ...(summary.totals || {}) },
            validation: { ...(summary.validation || {}) },
            is_preview: true,
        };
    }

    function previewRow(frm) {
        if (!isReady(frm)) return null;
        return previewRowData(stateFor(frm));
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

    function retiredPreviewMessage() {
        return "Cutting plan preview sessions are no longer used. Recalculate the plan to save the first recommended result.";
    }

    async function preview(frm, _settings) {
        if (!frm || !frm.doc || !frm.doc.name) return false;
        frappe.msgprint(translate(retiredPreviewMessage()));
        return false;
    }

    async function commit(frm, _toolSettings) {
        if (!frm || !frm.doc) return false;
        frappe.msgprint(translate(retiredPreviewMessage()));
        return false;
    }

    async function candidateRequest(frm, _candidateId, _continueSearch = false) {
        if (!frm || !frm.doc) return false;
        frappe.msgprint(translate(retiredPreviewMessage()));
        return false;
    }

    function applyCalculationRejection(state, payload) {
        state.status = "error";
        state.previewId = null;
        state.payload = null;
        state.addonCutterRejections = Array.isArray(payload && payload.addon_cutter_rejections)
            ? payload.addon_cutter_rejections
            : [];
        state.error = state.addonCutterRejections.length
            ? "The cutting plan was not calculated. Correct the cutter and the add-on, then calculate again."
            : "No manufacturing-valid cutting plan was found.";
    }

    function serverCalculationMessage(error) {
        const response = (error && (error.responseJSON || error)) || {};
        const type = typeof response.exc_type === "string" ? response.exc_type : "";
        if (type && ["ValidationError", "PermissionError", "MandatoryError"].indexOf(type) === -1) {
            return "";
        }
        let value = response._server_messages;
        if (typeof value === "string") {
            try { value = JSON.parse(value); } catch (parseError) { return ""; }
        }
        if (!Array.isArray(value)) return "";
        return value.map((item) => {
            if (typeof item !== "string") return item && item.message ? String(item.message) : "";
            try { item = JSON.parse(item); } catch (parseError) { return item; }
            return item && item.message ? String(item.message) : "";
        }).map((text) => String(text || "").replace(/<br\s*\/?\s*>/gi, "\n").replace(/<\/?[a-z!][^>]*>/gi, "").trim()).filter(Boolean).join("\n");
    }

    function publicCalculationError(error) {
        const server = serverCalculationMessage(error);
        if (server && !/reload the page/i.test(server)) return server;
        const frontend = window.AlmdinaFrontend;
        if (frontend && typeof frontend.errorMessage === "function") {
            const extracted = String(frontend.errorMessage(error, "") || "").trim();
            if (extracted
                && extracted.indexOf("The operation could not be completed") !== 0
                && !/reload the page/i.test(extracted)) {
                return extracted;
            }
        }
        const direct = error && typeof error.message === "string" ? error.message.trim() : "";
        if (direct && !/reload the page/i.test(direct)) return direct;
        return "No manufacturing-valid cutting plan was found.";
    }

    window.AlmdinaPlanPreviewSession = Object.freeze({
        publicCalculationError,
        snapshot,
        selectCandidate: (frm, id) => candidateRequest(frm, id),
        continueSearch: frm => candidateRequest(frm, null, true),
        reset,
        invalidate,
        isBusy,
        isReady,
        isCommittable,
        previewPlan,
        previewRow,
        displayedPreviewRow,
        preview,
        commit,
    });
})();
