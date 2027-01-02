(() => {
    "use strict";

    if (window.AlmdinaPlanRecalculationJob) return;

    const ENQUEUE_METHOD =
        "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.enqueue_system_plan_recalculation";
    const STATUS_METHOD =
        "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.get_system_plan_recalculation_status";
    const REALTIME_EVENT = "almdina_system_plan_recalculation";
    const LOCAL_EVENT = "almdina:plan-recalculation-updated";
    const STATE_KEY = "__almdinaPlanRecalcJob";
    const OWNER_KEY = "__almdinaPlanRecalcJobOwner";
    const STATUS_REQUEST_KEY = "__almdinaPlanRecalcStatusRequest";
    const STATUS_INFLIGHT_KEY = "__almdinaPlanRecalcStatusInFlight";
    const LISTENER_KEY = "__almdinaPlanRecalcRealtimeBound";
    const OVERLAY_KEY = "__almdinaPlanRecalcOverlay";
    const INFLIGHT_KEY = "__almdinaPlanRecalcInFlight";
    const QUEUE_STALL_MS = 60000;
    const ACTIVE = new Set(["queued", "running", "cancelling", "waiting_for_save"]);
    const TERMINAL = new Set(["idle", "completed", "failed", "cancelled"]);

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions) return false;
        if (frm && typeof permissions.canDocument === "function") {
            return Boolean(permissions.canDocument(frm, capability));
        }
        return typeof permissions.can === "function" && Boolean(permissions.can(capability));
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

    function emptyState() {
        return {
            status: "idle",
            generation: 0,
            pending_rerun: false,
            error: "",
            queuedAt: 0,
            stalled: false,
            job_id: "",
            plan_name: "",
            plan_revision: 0,
        };
    }

    function capture(frm) {
        const context = documentContext();
        return context && typeof context.capture === "function" ? context.capture(frm) : null;
    }

    function ownsCurrent(frm, token) {
        const context = documentContext();
        return Boolean(token && context && typeof context.isCurrent === "function"
            && context.isCurrent(frm, token));
    }

    function ownsStoredState(frm) {
        if (!frm || !frm[OWNER_KEY]) return false;
        const context = documentContext();
        if (context && typeof context.isSameDocument === "function") {
            return context.isSameDocument(frm, frm[OWNER_KEY]);
        }
        const current = capture(frm);
        const owner = frm[OWNER_KEY];
        return Boolean(current && current.identity === owner.identity
            && current.generation === owner.generation);
    }

    function snapshot(frm) {
        return ownsStoredState(frm) ? frm[STATE_KEY] : emptyState();
    }

    function isActive(frm) {
        return ACTIVE.has(String(snapshot(frm).status || "idle"));
    }

    function planTabActive(frm) {
        const bootstrap = window.AlmdinaCuttingPlanSurfaceBootstrap;
        if (bootstrap && typeof bootstrap.workspaceActive === "function") {
            return Boolean(bootstrap.workspaceActive(frm));
        }
        const coordinator = window.AlmdinaWorkspaceSyncCoordinator;
        if (coordinator && typeof coordinator.isActive === "function") {
            return Boolean(coordinator.isActive(frm, "plan"));
        }
        const fieldname = String(
            frm
            && frm.layout
            && frm.layout.current_tab
            && frm.layout.current_tab.df
            && frm.layout.current_tab.df.fieldname
            || ""
        );
        return fieldname === "results_tab";
    }

    function dispatch(frm) {
        window.dispatchEvent(new CustomEvent(LOCAL_EVENT, {
            detail: {
                frm,
                orderName: frm && frm.doc ? frm.doc.name : null,
                state: snapshot(frm),
            },
        }));
        syncOverlay(frm);
    }

    function applyState(frm, payload, options = {}) {
        if (!frm || !frm.doc) return snapshot(frm);
        const incomingGeneration = Number(payload && payload.generation || 0);
        const current = snapshot(frm);
        if (
            !options.force
            && incomingGeneration
            && Number(current.generation || 0) > incomingGeneration
        ) {
            return current;
        }
        const incomingStatus = String((payload && payload.status) || "idle");
        const normalizedStatus = incomingStatus === "cancelled" ? "idle" : incomingStatus;
        if (
            !options.force
            && incomingGeneration
            && incomingGeneration === Number(current.generation || 0)
            && TERMINAL.has(String(current.status || "idle"))
            && ACTIVE.has(normalizedStatus)
        ) {
            return current;
        }
        const next = {
            status: normalizedStatus,
            generation: incomingGeneration || Number(current.generation || 0),
            pending_rerun: Boolean(payload && payload.pending_rerun),
            error: normalizedStatus === "failed" ? String((payload && payload.error) || "") : "",
            queuedAt: ACTIVE.has(normalizedStatus)
                ? (current.queuedAt || Date.now())
                : 0,
            stalled: false,
            job_id: String((payload && payload.job_id) || current.job_id || ""),
            plan_name: String((payload && payload.plan_name) || current.plan_name || ""),
            plan_revision: Number((payload && payload.plan_revision) || current.plan_revision || 0),
        };
        if (next.status === "queued" && next.queuedAt && (Date.now() - next.queuedAt) >= QUEUE_STALL_MS) {
            next.stalled = true;
        }
        frm[STATE_KEY] = next;
        frm[OWNER_KEY] = capture(frm);
        if (ACTIVE.has(next.status)) frm[INFLIGHT_KEY] = true;
        dispatch(frm);
        return next;
    }

    async function call(method, args) {
        const response = await frappe.call({
            method,
            args,
            freeze: false,
        });
        return response && response.message !== undefined ? response.message : null;
    }

    function syncCoordinator() {
        return window.AlmdinaWorkspaceSyncCoordinator || null;
    }

    async function refreshPlanWorkspace(frm, ownerToken = capture(frm)) {
        if (!ownsCurrent(frm, ownerToken)) return;
        if (!planTabActive(frm)) return;
        const coordinator = syncCoordinator();
        if (!coordinator || typeof coordinator.refresh !== "function") return;
        await coordinator.refresh(frm, ["plan"], {
            force: true,
            activeOnly: true,
            reason: "background_recalculation",
            ownerToken,
        });
    }

    function planTabRoot(frm) {
        const wrapper = frm && frm.wrapper;
        const node = wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
        if (node && node.querySelector) {
            const pane = node.querySelector(
                "#door-cutting-order-results_tab, .tab-pane[id$='-results_tab'], .form-tab-content [data-fieldname='results_tab'], [data-fieldname='results_tab'].form-section, .tab-pane[data-fieldname='results_tab']"
            );
            if (pane) return pane;
        }
        const field = frm && frm.fields_dict && (
            frm.fields_dict.results_tab || frm.fields_dict.cutting_plan_html
        );
        if (field && field.$wrapper && field.$wrapper.length) return field.$wrapper.get(0);
        return node && node.querySelector
            ? node.querySelector('[data-fieldname="cutting_plan_html"]')
            : null;
    }

    function overlayCopy(state) {
        if (state && state.status === "queued") {
            return {
                title: translate("Waiting to start the cutting plan calculation"),
                body: translate("You can keep working in the rest of the system"),
            };
        }
        return {
            title: translate("Calculating the cutting plan"),
            body: translate("You can keep working in the rest of the system"),
        };
    }

    function syncOverlay(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const root = planTabRoot(frm);
        if (!root) return;
        const active = isActive(frm) && planTabActive(frm);
        let overlay = root.querySelector(".dco-plan-recalc-overlay");
        const failed = String(snapshot(frm).status || "") === "failed" && planTabActive(frm);
        let failure = root.querySelector(".dco-plan-recalc-failure");
        if (!failed) {
            if (failure) failure.remove();
        } else if (!failure) {
            failure = document.createElement("div");
            failure.className = "dco-plan-recalc-failure";
            failure.setAttribute("role", "alert");
            failure.textContent = snapshot(frm).error
                || translate("The cutting plan calculation failed. The previous saved plan was kept.");
            root.insertBefore(failure, root.firstChild);
        } else {
            failure.textContent = snapshot(frm).error
                || translate("The cutting plan calculation failed. The previous saved plan was kept.");
        }
        if (!active) {
            if (overlay) overlay.remove();
            root.classList.remove("is-plan-recalculating");
            root.removeAttribute("aria-busy");
            frm[OVERLAY_KEY] = false;
            return;
        }
        const copy = overlayCopy(snapshot(frm));
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.className = "dco-plan-recalc-overlay";
            overlay.setAttribute("role", "status");
            overlay.setAttribute("aria-live", "polite");
            overlay.innerHTML = `
                <div class="dco-plan-recalc-overlay__panel">
                    <span class="dco-plan-recalc-overlay__spinner" aria-hidden="true"></span>
                    <strong class="dco-plan-recalc-overlay__title"></strong>
                    <span class="dco-plan-recalc-overlay__body"></span>
                </div>`;
            if (getComputedStyle(root).position === "static") {
                root.style.position = "relative";
            }
            root.appendChild(overlay);
        }
        overlay.querySelector(".dco-plan-recalc-overlay__title").textContent = copy.title;
        overlay.querySelector(".dco-plan-recalc-overlay__body").textContent = copy.body;
        root.classList.add("is-plan-recalculating");
        root.setAttribute("aria-busy", "true");
        frm[OVERLAY_KEY] = true;
    }

    async function fetchStatus(frm, options = {}) {
        if (!frm || !frm.doc || !frm.doc.name || (frm.is_new && frm.is_new())) return snapshot(frm);
        const ownerToken = capture(frm);
        if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
        if (!options.force && !planTabActive(frm) && !options.allowInactive) return snapshot(frm);
        if (frm[STATUS_INFLIGHT_KEY]) return snapshot(frm);
        const orderName = frm.doc.name;
        const requestId = (Number(frm[STATUS_REQUEST_KEY] || 0) + 1);
        frm[STATUS_REQUEST_KEY] = requestId;
        frm[STATUS_INFLIGHT_KEY] = true;
        try {
            const payload = await call(STATUS_METHOD, { order_name: orderName });
            if (!ownsCurrent(frm, ownerToken)
                || frm[STATUS_REQUEST_KEY] !== requestId) return snapshot(frm);
            const previous = snapshot(frm);
            const next = applyState(frm, payload || emptyState());
            const finishedInFlight = Boolean(frm[INFLIGHT_KEY]) && !ACTIVE.has(next.status);
            if ((ACTIVE.has(previous.status) || finishedInFlight) && !ACTIVE.has(next.status) && planTabActive(frm)) {
                await refreshPlanWorkspace(frm, ownerToken);
                await closePlanEditAfterSuccess(frm, next);
                frm[INFLIGHT_KEY] = false;
            }
            return next;
        } catch (error) {
            console.debug("System plan recalculation status read failed", error);
            return snapshot(frm);
        } finally {
            if (frm[STATUS_REQUEST_KEY] === requestId) frm[STATUS_INFLIGHT_KEY] = false;
        }
    }

    async function closePlanEditAfterSuccess(frm, state) {
        if (!state || state.status !== "completed") return;
        const editor = window.AlmdinaPlanEditSessionUX;
        if (editor && typeof editor.isEditing === "function" && editor.isEditing(frm)
            && typeof editor.cancelEditing === "function") {
            try {
                await editor.cancelEditing(frm);
            } catch (error) {
                console.debug("Plan edit session close after auto-save failed", error);
            }
        }
    }

    function onRealtime(payload) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order" || !payload) return;
        if (String(payload.order_name || "") !== String(frm.doc && frm.doc.name || "")) return;
        const context = documentContext();
        const token = context && typeof context.capture === "function" ? context.capture(frm) : null;
        if (context && token && typeof context.isCurrent === "function" && !context.isCurrent(frm, token)) {
            return;
        }
        if (!planTabActive(frm)) {
            return;
        }
        const previous = snapshot(frm);
        const incomingGeneration = Number(payload.generation || 0);
        if (incomingGeneration && Number(previous.generation || 0) > incomingGeneration) {
            return;
        }
        applyState(frm, payload);
        fetchStatus(frm, { force: true }).catch((error) => {
            console.debug("Plan tab status sync after realtime failed", error);
        });
    }

    function onRealtimeConnect() {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        if (!planTabActive(frm) || frm[STATUS_INFLIGHT_KEY]) return;
        fetchStatus(frm, { force: true }).catch((error) => {
            console.debug("System plan recalculation reconnect sync failed", error);
        });
    }

    function unbindRealtime() {
        if (!window[LISTENER_KEY]) return;
        if (frappe.realtime && typeof frappe.realtime.off === "function") {
            frappe.realtime.off(REALTIME_EVENT, onRealtime);
            frappe.realtime.off("connect", onRealtimeConnect);
        }
        window[LISTENER_KEY] = false;
    }

    function bindRealtime() {
        if (window[LISTENER_KEY]) return;
        if (!frappe.realtime || typeof frappe.realtime.on !== "function") return;
        frappe.realtime.on(REALTIME_EVENT, onRealtime);
        frappe.realtime.on("connect", onRealtimeConnect);
        window[LISTENER_KEY] = true;
    }

    function overlayFromPlan(frm) {
        const owner = window.AlmdinaPlanWorkspaceState;
        const state = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
        return state && state.data && state.data.background_recalculation
            ? state.data.background_recalculation
            : null;
    }

    function bind(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return false;
        bindRealtime();
        const context = documentContext();
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, "plan-recalculation-job", () => {
                syncOverlay(frm);
            });
        }
        const overlay = overlayFromPlan(frm);
        if (overlay) applyState(frm, overlay);
        if (planTabActive(frm) && !frm[STATUS_INFLIGHT_KEY]) {
            fetchStatus(frm, { force: true }).catch(() => {});
        } else {
            syncOverlay(frm);
        }
        return true;
    }

    function shouldEnqueueAfterSave(frm, impact) {
        if (!frm || frm.doctype !== "Door Cutting Order") return false;
        if (frm.is_new && frm.is_new()) return false;
        if (frm.__almdina_preserve_edit_session_after_save) return false;
        if (frm.__almdina_order_checkpoint_save_in_progress) return false;
        if (!can(frm, "recalculate_plan")) return false;
        const resources = (impact && impact.resources) || [];
        return resources.includes("plan");
    }

    function settingsArgs(orderName, settings) {
        const values = settings || {};
        const args = {
            order_name: orderName,
            force_recalculate: 1,
        };
        [
            "packing_mode",
            "cutting_machine_type",
            "kerf_mm",
            "trim_margin_mm",
            "optimization_time_limit_sec",
            "deduct_edge_thickness",
            "liner_tool_diameter_mm",
            "handle_recess_tool_diameter_mm",
            "rear_groove_tool_diameter_mm",
        ].forEach((fieldname) => {
            if (Object.prototype.hasOwnProperty.call(values, fieldname) && values[fieldname] !== undefined) {
                args[fieldname] = values[fieldname];
            }
        });
        return args;
    }

    async function enqueueAfterSave(frm, impact) {
        if (!shouldEnqueueAfterSave(frm, impact)) return snapshot(frm);
        const ownerToken = capture(frm);
        if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
        const orderName = frm.doc.name;
        const stateAtStart = frm[STATE_KEY];
        applyState(frm, {
            status: "queued",
            generation: Number((stateAtStart && stateAtStart.generation) || 0),
        }, { force: true });
        try {
            const payload = await call(ENQUEUE_METHOD, { order_name: orderName });
            if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
            const next = frm[STATE_KEY] === stateAtStart
                ? applyState(frm, payload || emptyState())
                : snapshot(frm);
            if (payload && payload.queued) {
                const coordinator = syncCoordinator();
                if (coordinator && typeof coordinator.invalidate === "function") {
                    coordinator.invalidate(frm, ["cost"], "plan_recalculation_required");
                }
            }
            return next;
        } catch (error) {
            console.error("Background system plan recalculation enqueue failed", error);
            applyState(frm, emptyState(), { force: true });
            return snapshot(frm);
        }
    }

    async function enqueueManual(frm, settings) {
        if (!frm || !frm.doc || !frm.doc.name) return false;
        const ownerToken = capture(frm);
        if (!ownsCurrent(frm, ownerToken)) return false;
        applyState(frm, {
            status: "queued",
            generation: Number(snapshot(frm).generation || 0),
        }, { force: true });
        try {
            const payload = await call(ENQUEUE_METHOD, settingsArgs(frm.doc.name, settings));
            if (!ownsCurrent(frm, ownerToken)) return false;
            applyState(frm, payload || emptyState(), { force: true });
            if (payload && payload.queued === false && payload.reason && payload.status === "idle") {
                if (payload.reason === "fresh") return true;
                frappe.msgprint(translate("Could not start the cutting plan calculation. Reload the page and try again."));
                return false;
            }
            return true;
        } catch (error) {
            if (ownsCurrent(frm, ownerToken)) applyState(frm, emptyState(), { force: true });
            throw error;
        }
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload(frm) { bind(frm); },
        refresh(frm) { bind(frm); },
        on_tab_change(frm) {
            bindRealtime();
            if (planTabActive(frm)) {
                fetchStatus(frm, { force: true }).catch((error) => {
                    console.debug("Plan tab status sync after tab return failed", error);
                });
            } else {
                syncOverlay(frm);
            }
        },
    });

    window.addEventListener("almdina:workspace-freshness-changed", () => {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const overlay = overlayFromPlan(frm);
        if (!overlay) return;
        applyState(frm, overlay);
    });

    window.addEventListener("almdina:plan-workspace-updated", () => {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const overlay = overlayFromPlan(frm);
        if (overlay) applyState(frm, overlay);
        else syncOverlay(frm);
    });

    window.AlmdinaPlanRecalculationJob = Object.freeze({
        ENQUEUE_METHOD,
        STATUS_METHOD,
        REALTIME_EVENT,
        QUEUE_STALL_MS,
        snapshot,
        isActive,
        planTabActive,
        shouldEnqueueAfterSave,
        enqueueAfterSave,
        enqueueManual,
        fetchStatus,
        bind,
        applyState,
        syncOverlay,
    });
})();
