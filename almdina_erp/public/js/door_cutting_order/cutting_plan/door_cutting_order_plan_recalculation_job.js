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
    const POLL_DELAY_KEY = "__almdinaPlanRecalcPollDelay";
    const LISTENER_KEY = "__almdinaPlanRecalcRealtimeBound";
    const POLL_MS = 4000;
    const POLL_BACKUP_MS = 8000;
    const POLL_MAX_MS = 12000;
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

    function emptyState() {
        return {
            status: "idle",
            generation: 0,
            pending_rerun: false,
            error: "",
            queuedAt: 0,
            stalled: false,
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

    function dispatch(frm) {
        window.dispatchEvent(new CustomEvent(LOCAL_EVENT, {
            detail: {
                frm,
                orderName: frm && frm.doc ? frm.doc.name : null,
                state: snapshot(frm),
            },
        }));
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
        };
        if (next.status === "queued" && next.queuedAt && (Date.now() - next.queuedAt) >= QUEUE_STALL_MS) {
            next.stalled = true;
        }
        frm[STATE_KEY] = next;
        frm[OWNER_KEY] = capture(frm);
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

    async function refreshWorkspaces(frm, ownerToken = capture(frm)) {
        if (!ownsCurrent(frm, ownerToken)) return;
        const costOwner = window.AlmdinaCostWorkspaceState;
        const before = costOwner && typeof costOwner.snapshot === "function"
            ? costOwner.snapshot(frm)
            : null;
        const priorStatus = before && before.data
            ? String(before.data.price_approval_status || "")
            : "";
        const coordinator = syncCoordinator();
        if (!coordinator || typeof coordinator.refresh !== "function") return;
        await coordinator.refresh(frm, ["plan", "cost"], {
            force: true,
            activeOnly: false,
            reason: "background_recalculation",
            ownerToken,
        });
        if (!ownsCurrent(frm, ownerToken)) return;
        const after = costOwner && typeof costOwner.snapshot === "function"
            ? costOwner.snapshot(frm)
            : null;
        const nextStatus = after && after.data
            ? String(after.data.price_approval_status || "")
            : "";
        const approvalUx = window.AlmdinaFinalPriceApprovalUX;
        if (
            priorStatus === "Approved"
            && nextStatus === "Unapproved"
            && approvalUx
            && typeof approvalUx.notifyAutoInvalidation === "function"
        ) {
            approvalUx.notifyAutoInvalidation(frm, { signal: true });
        }
    }

    function stopPolling(frm) {
        const context = documentContext();
        if (context && typeof context.cancelEffect === "function") {
            context.cancelEffect(frm, "plan-recalculation-poll");
        }
    }

    function backupPollDelay() {
        return window[LISTENER_KEY] ? POLL_BACKUP_MS : POLL_MS;
    }

    function nextPollDelay(frm, failed) {
        const baseline = backupPollDelay();
        const current = Number(frm[POLL_DELAY_KEY] || baseline);
        const next = failed ? Math.min(POLL_MAX_MS, Math.max(baseline, current * 2)) : baseline;
        frm[POLL_DELAY_KEY] = next;
        return next;
    }

    function schedulePoll(frm, delay) {
        if (!isActive(frm)) {
            stopPolling(frm);
            frm[POLL_DELAY_KEY] = backupPollDelay();
            return;
        }
        const context = documentContext();
        if (!context || typeof context.schedule !== "function") return;
        const ownerToken = capture(frm);
        context.schedule(frm, "plan-recalculation-poll", async () => {
            if (!ownsCurrent(frm, ownerToken)) return;
            await fetchStatus(frm, { fromPoll: true });
        }, delay == null ? Number(frm[POLL_DELAY_KEY] || backupPollDelay()) : delay);
    }

    async function fetchStatus(frm, options = {}) {
        if (!frm || !frm.doc || !frm.doc.name || (frm.is_new && frm.is_new())) return snapshot(frm);
        const ownerToken = capture(frm);
        if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
        if (frm[STATUS_INFLIGHT_KEY]) return snapshot(frm);
        const orderName = frm.doc.name;
        const requestId = (Number(frm[STATUS_REQUEST_KEY] || 0) + 1);
        frm[STATUS_REQUEST_KEY] = requestId;
        frm[STATUS_INFLIGHT_KEY] = true;
        const stateAtStart = frm[STATE_KEY];
        try {
            const payload = await call(STATUS_METHOD, { order_name: orderName });
            if (!ownsCurrent(frm, ownerToken)
                || frm[STATUS_REQUEST_KEY] !== requestId) return snapshot(frm);
            const previous = snapshot(frm);
            const next = applyState(frm, payload || emptyState());
            frm[POLL_DELAY_KEY] = backupPollDelay();
            if (ACTIVE.has(previous.status) && !ACTIVE.has(next.status)) {
                stopPolling(frm);
                await refreshWorkspaces(frm, ownerToken);
            } else if (ownsCurrent(frm, ownerToken) && isActive(frm)) {
                schedulePoll(frm);
            } else {
                stopPolling(frm);
            }
            return next;
        } catch (error) {
            console.debug("System plan recalculation status read failed", error);
            if (ownsCurrent(frm, ownerToken) && isActive(frm)) {
                schedulePoll(frm, nextPollDelay(frm, true));
            }
            return snapshot(frm);
        } finally {
            if (frm[STATUS_REQUEST_KEY] === requestId) frm[STATUS_INFLIGHT_KEY] = false;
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
        const previous = snapshot(frm);
        const incomingGeneration = Number(payload.generation || 0);
        if (incomingGeneration && Number(previous.generation || 0) > incomingGeneration) {
            return;
        }
        const next = applyState(frm, payload);
        if (ACTIVE.has(next.status)) {
            if (!frm[STATUS_INFLIGHT_KEY]) schedulePoll(frm, backupPollDelay());
            return;
        }
        stopPolling(frm);
        if (ACTIVE.has(previous.status) && !ACTIVE.has(next.status)) {
            refreshWorkspaces(frm, token).catch((error) => {
                console.debug("Workspace refresh after background recalc failed", error);
            });
        }
    }

    function onRealtimeConnect() {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        if (!isActive(frm) || frm[STATUS_INFLIGHT_KEY]) return;
        fetchStatus(frm).catch((error) => {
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
                stopPolling(frm);
            });
        }
        const overlay = overlayFromPlan(frm);
        if (overlay && ACTIVE.has(String(overlay.status || ""))) {
            applyState(frm, overlay);
        }
        if (isActive(frm) && !frm[STATUS_INFLIGHT_KEY]) schedulePoll(frm);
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

    async function enqueueAfterSave(frm, impact) {
        if (!shouldEnqueueAfterSave(frm, impact)) return snapshot(frm);
        const ownerToken = capture(frm);
        if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
        const orderName = frm.doc.name;
        const stateAtStart = frm[STATE_KEY];
        try {
            const payload = await call(ENQUEUE_METHOD, { order_name: orderName });
            if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
            // A status poll or realtime event may already have advanced this job.
            const next = frm[STATE_KEY] === stateAtStart
                ? applyState(frm, payload || emptyState())
                : snapshot(frm);
            if (isActive(frm) && !frm[STATUS_INFLIGHT_KEY]) schedulePoll(frm);
            if (payload && payload.queued) {
                const coordinator = syncCoordinator();
                if (coordinator && typeof coordinator.invalidate === "function") {
                    coordinator.invalidate(frm, ["cost"], "plan_recalculation_required");
                }
            }
            return next;
        } catch (error) {
            console.error("Background system plan recalculation enqueue failed", error);
            return snapshot(frm);
        }
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload(frm) { bind(frm); },
        refresh(frm) { bind(frm); },
    });

    window.addEventListener("almdina:workspace-freshness-changed", () => {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const overlay = overlayFromPlan(frm);
        if (!overlay) return;
        applyState(frm, overlay);
        if (isActive(frm) && !frm[STATUS_INFLIGHT_KEY]) schedulePoll(frm);
        else stopPolling(frm);
    });

    window.AlmdinaPlanRecalculationJob = Object.freeze({
        ENQUEUE_METHOD,
        STATUS_METHOD,
        REALTIME_EVENT,
        QUEUE_STALL_MS,
        snapshot,
        isActive,
        shouldEnqueueAfterSave,
        enqueueAfterSave,
        fetchStatus,
        bind,
        applyState,
    });
})();
