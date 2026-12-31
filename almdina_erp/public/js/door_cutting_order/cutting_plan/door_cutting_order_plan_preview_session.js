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
            searchBusy: false,
            searchJobId: null,
            searchStatus: "idle",
            searchError: null,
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
            searchBusy: Boolean(state.searchBusy),
            searchJobId: state.searchJobId,
            searchStatus: state.searchStatus || "idle",
            searchError: state.searchError,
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

    function detach(frm) {
        if (!frm) return;
        const previous = stateFor(frm);
        dropExpiry(previous);
        frm.__almdinaPreviewRestoreAttempted = false;
        frm[STATE_KEY] = { ...emptyState(), generation: previous.generation + 1 };
        dispatch(frm);
    }

    function reset(frm) {
        if (!frm) return;
        const previous = stateFor(frm);
        dropExpiry(previous);
        frm.__almdinaPreviewRestoreAttempted = false;
        if (previous.searchBusy && window.AlmdinaPlanWorkspaceAPI?.cancelSearch) {
            Promise.resolve(window.AlmdinaPlanWorkspaceAPI.cancelSearch(frm.doc.name, previous.previewId, previous.searchJobId)).catch(() => {});
        }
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
        if (state.searchBusy && window.AlmdinaPlanWorkspaceAPI?.cancelSearch && frm.doc) {
            Promise.resolve(window.AlmdinaPlanWorkspaceAPI.cancelSearch(frm.doc.name, state.previewId, state.searchJobId)).catch(() => {});
        }
        state.generation += 1;
        state.candidateBusy = false;
        state.searchBusy = false;
        state.searchJobId = null;
        state.searchStatus = "idle";
        state.searchError = null;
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

    function isSearching(frm) {
        return Boolean(stateFor(frm).searchBusy);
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

    async function preview(frm, settings) {
        if (!frm || !frm.doc || !frm.doc.name || isBusy(frm)) return false;
        const api = window.AlmdinaPlanWorkspaceAPI;
        if (!api || typeof api.preview !== "function") {
            frappe.msgprint(translate("Could not load the cutting plan preview service. Reload the page."));
            return false;
        }

        const state = stateFor(frm);
        const requestIdentity = identity(frm);
        const orderName = frm.doc.name;
        const requested = settingsSnapshot({ ...(settings || {}), packing_mode: "smart" });
        const generation = ++state.generation;
        state.activeRequestGeneration = generation;
        state.requestedSettings = requested;
        state.identity = requestIdentity;
        state.documentToken = window.AlmdinaDocumentContext?.capture?.(frm) || requestIdentity;
        const current = () => frm[STATE_KEY] === state
            && state.generation === generation
            && state.activeRequestGeneration === generation
            && identity(frm) === requestIdentity
            && ownsVisit(frm, state.documentToken);
        state.status = "previewing";
        state.previewId = null;
        state.payload = null;
        state.error = null;
        state.addonCutterRejections = [];
        dispatch(frm);
        try {
            const payload = await api.preview(orderName, { ...requested });
            if (!current()) return false;
            if (payload && payload.calculation_rejected) {
                applyCalculationRejection(state, payload);
                dispatch(frm);
                return false;
            }
            if (!payload || !payload.preview_id || !payload.plan
                || payload.order_name !== orderName
                || !payload.source_plan_name
                || !payload.source_plan_modified
                || !Number.isInteger(Number(payload.source_plan_revision))
                || Number(payload.source_plan_revision) < 1) {
                throw new Error("Invalid cutting-plan preview response");
            }
            if (!matchesSettings(payload, requested) || !validPortfolio(payload)) {
                throw new Error("Cutting-plan preview settings do not match the requested settings");
            }
            state.status = "ready";
            state.previewId = payload.preview_id;
            state.payload = payload;
            state.expiresAt = payload.expires_in_sec == null ? null : Date.now() + Number(payload.expires_in_sec) * 1000;
            armExpiry(frm, state);
            state.error = null;
            state.addonCutterRejections = [];
            dispatch(frm);
            return true;
        } catch (error) {
            if (!current()) return false;
            state.status = "error";
            state.previewId = null;
            state.payload = null;
            state.error = publicCalculationError(error);
            dispatch(frm);
            throw error;
        }
    }

    async function commit(frm, toolSettings) {
        if (!frm || !frm.doc || !isCommittable(frm) || isBusy(frm)) return false;
        const searchState = stateFor(frm);
        if (searchState.searchBusy && window.AlmdinaPlanWorkspaceAPI?.cancelSearch) {
            Promise.resolve(window.AlmdinaPlanWorkspaceAPI.cancelSearch(
                frm.doc.name, searchState.previewId, searchState.searchJobId
            )).catch(() => {});
            searchState.searchBusy = false;
            searchState.searchStatus = "cancelling";
        }
        const api = window.AlmdinaPlanWorkspaceAPI;
        if (!api || typeof api.commitPreview !== "function") return false;

        const state = stateFor(frm);
        const previewId = state.previewId;
        const commitGeneration = state.generation;
        const requestIdentity = identity(frm);
        const orderName = frm.doc.name;
        const requestToken = window.AlmdinaDocumentContext?.capture?.(frm) || requestIdentity;
        const current = () => frm[STATE_KEY] === state
            && state.generation === commitGeneration
            && state.previewId === previewId
            && state.status === "saving"
            && identity(frm) === requestIdentity
            && ownsVisit(frm, requestToken);
        state.pendingToolSettings = toolSettings && typeof toolSettings === "object" ? toolSettings : null;
        state.status = "saving";
        state.error = null;
        dispatch(frm);
        async function finishUncertain(allowReconciliation = true) {
            const confirmed = allowReconciliation
                && await reconcileCommittedPreview(api, state, orderName);
            if (!current()) return false;
            if (confirmed) {
                frm[STATE_KEY] = { ...emptyState(), generation: state.generation + 1 };
                dispatch(frm);
                return { reconciled_commit: true };
            }
            state.status = "stale";
            state.previewId = null;
            state.payload = null;
            state.error = "The cutting plan save could not be confirmed. Check the saved plan, then create a new preview.";
            dispatch(frm);
            frappe.msgprint(translate(state.error));
            return false;
        }
        try {
            const result = await api.commitPreview(orderName, previewId, state.payload?.candidate_id, state.pendingToolSettings);
            if (!current()) return false;
            if (!exactCommitReceipt(result, state, orderName)) {
                // A contradictory receipt is never promoted to a success by a
                // later read. Only absent or lost replies need reconciliation.
                return finishUncertain(result == null || result === false);
            }
            dropExpiry(state);
            frm[STATE_KEY] = { ...emptyState(), generation: state.generation + 1 };
            dispatch(frm);
            return result;
        } catch (error) {
            if (!current()) return false;
            const reconciled = await finishUncertain();
            if (reconciled) return reconciled;
            // A rejected or uncertain transaction consumes the token; the
            // operator must create a new preview instead of replaying it.
            state.error = String((error && (error.message || error)) || "Could not save the preview.");
            dispatch(frm);
            throw error;
        }
    }

    function applyContinuedPreview(frm, state, payload) {
        state.previewId = payload.preview_id;
        state.payload = payload;
        state.expiresAt = Date.now() + Number(payload.expires_in_sec || 0) * 1000;
        armExpiry(frm, state);
        state.searchBusy = false;
        state.searchStatus = "completed";
        state.searchError = null;
        state.error = null;
        state.status = "ready";
    }

    async function resumeSearch(frm) {
        const state = stateFor(frm);
        if (!state.searchBusy || !state.searchJobId) return false;
        const api = window.AlmdinaPlanWorkspaceAPI;
        const token = state.previewId;
        const generation = state.generation;
        const current = () => frm[STATE_KEY] === state
            && state.generation === generation
            && state.identity === identity(frm)
            && ownsVisit(frm, state.documentToken);
        try {
            const job = window.AlmdinaPlanPreviewSearchJob;
            let finished = job && typeof job.waitForTerminal === "function"
                ? await job.waitForTerminal(frm, {
                    job_id: state.searchJobId,
                    preview_id: token,
                    status: state.searchStatus,
                    generation: 0,
                })
                : await api.searchStatus(frm.doc.name, token, state.searchJobId);
            if (!current()) return false;
            if (String(finished.status || "") !== "completed") {
                state.searchBusy = false;
                state.searchStatus = String(finished.status || "failed");
                if (state.searchStatus === "failed") {
                    state.searchError = "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again.";
                }
                dispatch(frm);
                return false;
            }
            const payload = await api.searchResult(frm.doc.name, finished.jobId || state.searchJobId);
            if (!current() || !payload || !payload.preview_id) return false;
            applyContinuedPreview(frm, state, payload);
            if (typeof api.acknowledgeSearch === "function") {
                Promise.resolve(api.acknowledgeSearch(frm.doc.name, finished.jobId || state.searchJobId, payload.preview_id)).catch(() => {});
            }
            dispatch(frm);
            return true;
        } catch (_error) {
            if (current()) {
                state.searchBusy = false;
                state.searchStatus = "failed";
                state.searchError = "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again.";
                dispatch(frm);
            }
            return false;
        }
    }

    async function continueSearch(frm) {
        if (!isReady(frm) || isBusy(frm) || isSearching(frm)) return false;
        const state = stateFor(frm), api = window.AlmdinaPlanWorkspaceAPI;
        if (!api || typeof api.continueSearch !== "function") return false;
        if (!state.payload.can_continue) return false;
        const token = state.previewId;
        const generation = state.generation;
        const requestIdentity = identity(frm);
        state.searchBusy = true;
        state.searchStatus = "queued";
        state.searchError = null;
        dispatch(frm);
        const current = () => frm[STATE_KEY] === state
            && state.generation === generation
            && state.previewId === token
            && state.identity === requestIdentity
            && ownsVisit(frm, state.documentToken);
        try {
            const started = await api.continueSearch(frm.doc.name, token);
            if (!current()) return false;
            if (started && started.plan && started.preview_id) {
                if (!validPortfolio(started) || !matchesSettings(started, state.requestedSettings)) {
                    throw new Error("Invalid search response");
                }
                applyContinuedPreview(frm, state, started);
                dispatch(frm);
                return true;
            }
            if (!started || !started.job_id) throw new Error("Invalid search response");
            state.searchJobId = started.job_id;
            state.searchStatus = String(started.status || "queued");
            dispatch(frm);
            const job = window.AlmdinaPlanPreviewSearchJob;
            let finished = job && typeof job.waitForTerminal === "function"
                ? await job.waitForTerminal(frm, started)
                : started;
            if ((!finished || ["queued", "running", "cancelling"].includes(String(finished.status || "")))
                && typeof api.searchStatus === "function") {
                while (current()) {
                    finished = await api.searchStatus(frm.doc.name, token, started.job_id);
                    if (finished && !["queued", "running", "cancelling"].includes(String(finished.status || ""))) break;
                    await new Promise(resolve => window.setTimeout(resolve, 2000));
                }
            }
            if (!current()) return false;
            if (String(finished.status || "") === "cancelled") {
                state.searchBusy = false;
                state.searchStatus = "cancelled";
                dispatch(frm);
                return false;
            }
            if (String(finished.status || "") !== "completed") {
                throw new Error(finished.error || "Search failed");
            }
            const payload = typeof api.searchResult === "function"
                ? await api.searchResult(frm.doc.name, finished.jobId || started.job_id)
                : null;
            if (!current()) return false;
            if (!payload?.plan || payload.order_name !== frm.doc.name
                || !matchesSettings(payload, state.requestedSettings)
                || !payload.preview_id || !validPortfolio(payload)) {
                throw new Error("Invalid search response");
            }
            const previousCandidate = state.payload && state.payload.candidate_id;
            applyContinuedPreview(frm, state, payload);
            if (typeof api.acknowledgeSearch === "function") {
                Promise.resolve(api.acknowledgeSearch(frm.doc.name, finished.jobId || started.job_id, payload.preview_id)).catch(() => {});
            }
            dispatch(frm);
            if (previousCandidate && previousCandidate !== payload.candidate_id
                && payload.candidates?.some(candidate => candidate.candidate_id === previousCandidate)) {
                await candidateRequest(frm, previousCandidate);
            }
            return true;
        } catch (error) {
            if (current()) {
                state.searchBusy = false;
                state.searchStatus = "failed";
                state.searchError = "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again.";
                dispatch(frm);
            }
            throw error;
        }
    }

    async function candidateRequest(frm, candidateId) {
        if (!isReady(frm) || isBusy(frm)) return false;
        const state = stateFor(frm), api = window.AlmdinaPlanWorkspaceAPI;
        if (!api) return false;
        if (!state.payload.candidates?.some(c => c.candidate_id === candidateId)) return false;
        const token = state.previewId, generation = state.generation;
        state.candidateBusy = true;
        dispatch(frm);
        const current = () => frm[STATE_KEY] === state && state.generation === generation
            && state.previewId === token && state.identity === identity(frm) && ownsVisit(frm, state.documentToken);
        try {
            const payload = await api.selectCandidate(frm.doc.name, token, candidateId);
            if (!current()) return false;
            if (!payload?.plan || payload.order_name !== frm.doc.name || !matchesSettings(payload, state.requestedSettings)
                || payload.preview_id !== token || payload.candidate_id !== candidateId
                || payload.plan.preview_candidate_id !== candidateId
                || (state.payload.candidates.find(c => c.candidate_id === candidateId)?.geometry_fingerprint
                    && payload.geometry_fingerprint !== state.payload.candidates.find(c => c.candidate_id === candidateId).geometry_fingerprint)) {
                throw new Error("Invalid cutting-plan candidate response");
            }
            state.payload = { ...state.payload, plan: payload.plan, summary: payload.summary, candidate_id: candidateId };
            return true;
        } catch (error) {
            if (current()) {
                state.status = "stale";
                state.previewId = null;
                state.payload = null;
                state.error = String(error?.message || error);
            }
            throw error;
        } finally {
            if (frm[STATE_KEY] === state && state.generation === generation) {
                state.candidateBusy = false;
                dispatch(frm);
            }
        }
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
        continueSearch,
        detach,
        reset,
        invalidate,
        isBusy,
        isSearching,
        isReady,
        isCommittable,
        previewPlan,
        previewRow,
        displayedPreviewRow,
        preview,
        commit,
        restore,
    });

    async function restore(frm) {
        if (!frm || !frm.doc || !frm.doc.name) return false;
        const api = window.AlmdinaPlanWorkspaceAPI;
        if (!api || typeof api.restorePreview !== "function") return false;
        const requestIdentity = identity(frm);
        try {
            const restored = await api.restorePreview(frm.doc.name);
            if (identity(frm) !== requestIdentity) return false;
            const payload = restored && restored.preview;
            const search = (restored && restored.search) || {};
            if (!payload || !payload.preview_id || !payload.plan || payload.order_name !== frm.doc.name) {
                return false;
            }
            const state = stateFor(frm);
            state.status = "ready";
            state.previewId = payload.preview_id;
            state.payload = payload;
            state.requestedSettings = settingsSnapshot(payload.summary && payload.summary.settings);
            state.identity = requestIdentity;
            state.documentToken = window.AlmdinaDocumentContext?.capture?.(frm) || requestIdentity;
            state.expiresAt = payload.expires_in_sec == null ? null : Date.now() + Number(payload.expires_in_sec) * 1000;
            armExpiry(frm, state);
            state.searchJobId = search.job_id || null;
            state.searchStatus = String(search.status || "idle");
            state.searchBusy = ["queued", "running", "cancelling"].includes(state.searchStatus);
            state.searchError = state.searchStatus === "failed"
                ? "Could not finish the search for new cutting plan alternatives. You can keep working with the current plan or try again."
                : null;
            dispatch(frm);
            if (state.searchBusy) {
                Promise.resolve(resumeSearch(frm)).catch(() => {});
            } else if (state.searchStatus === "completed" && search.result_preview_id
                && search.result_preview_id !== payload.preview_id
                && typeof api.searchResult === "function") {
                const result = await api.searchResult(frm.doc.name, search.job_id);
                if (identity(frm) === requestIdentity && result && result.preview_id) {
                    applyContinuedPreview(frm, state, result);
                    dispatch(frm);
                    if (typeof api.acknowledgeSearch === "function") {
                        Promise.resolve(api.acknowledgeSearch(frm.doc.name, search.job_id, result.preview_id)).catch(() => {});
                    }
                }
            } else if (state.searchStatus === "completed"
                && search.result_preview_id
                && payload.preview_id === search.result_preview_id
                && typeof api.acknowledgeSearch === "function") {
                Promise.resolve(api.acknowledgeSearch(frm.doc.name, search.job_id, payload.preview_id)).catch(() => {});
            }
            return true;
        } catch (_error) {
            return false;
        }
    }
})();
