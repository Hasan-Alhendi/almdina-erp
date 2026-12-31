(() => {
    "use strict";

    if (window.AlmdinaPlanPreviewSearchJob) return;

    const REALTIME_EVENT = "almdina_cutting_plan_preview_search";
    const LOCAL_EVENT = "almdina:plan-preview-search-updated";
    const STATE_KEY = "__almdinaPlanPreviewSearchJob";
    const OWNER_KEY = "__almdinaPlanPreviewSearchJobOwner";
    const POLL_KEY = "__almdinaPlanPreviewSearchPoll";
    const LISTENER_KEY = "__almdinaPlanPreviewSearchRealtimeBound";
    const POLL_MS = 4000;
    const POLL_BACKUP_MS = 8000;
    const ACTIVE = new Set(["queued", "running", "cancelling"]);
    const TERMINAL = new Set(["idle", "completed", "failed", "cancelled"]);

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function emptyState() {
        return {
            jobId: "",
            previewId: "",
            status: "idle",
            generation: 0,
            resultPreviewId: "",
            error: "",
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
        return true;
    }

    function snapshot(frm) {
        return ownsStoredState(frm) && frm[STATE_KEY] ? frm[STATE_KEY] : emptyState();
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

    function applyState(frm, payload) {
        if (!frm || !frm.doc) return snapshot(frm);
        const incomingGeneration = Number(payload && payload.generation || 0);
        const current = snapshot(frm);
        if (incomingGeneration && Number(current.generation || 0) > incomingGeneration) {
            return current;
        }
        const incomingStatus = String((payload && payload.status) || "idle");
        if (
            incomingGeneration
            && incomingGeneration === Number(current.generation || 0)
            && TERMINAL.has(String(current.status || "idle"))
            && ACTIVE.has(incomingStatus)
        ) {
            return current;
        }
        const next = {
            jobId: String((payload && (payload.job_id || payload.jobId)) || current.jobId || ""),
            previewId: String((payload && (payload.preview_id || payload.previewId)) || current.previewId || ""),
            status: incomingStatus,
            generation: incomingGeneration || Number(current.generation || 0),
            resultPreviewId: String((payload && (payload.result_preview_id || payload.resultPreviewId)) || ""),
            error: incomingStatus === "failed" ? String((payload && payload.error) || "") : "",
        };
        frm[STATE_KEY] = next;
        frm[OWNER_KEY] = capture(frm);
        dispatch(frm);
        return next;
    }

    function stopPolling(frm) {
        const context = documentContext();
        if (context && typeof context.cancelEffect === "function") {
            context.cancelEffect(frm, "plan-preview-search-poll");
        }
        if (frm) frm[POLL_KEY] = false;
    }

    function schedulePoll(frm) {
        if (!isActive(frm)) {
            stopPolling(frm);
            return;
        }
        const context = documentContext();
        if (!context || typeof context.schedule !== "function") return;
        const ownerToken = capture(frm);
        frm[POLL_KEY] = true;
        context.schedule(frm, "plan-preview-search-poll", async () => {
            if (!ownsCurrent(frm, ownerToken)) return;
            await fetchStatus(frm);
        }, window[LISTENER_KEY] ? POLL_BACKUP_MS : POLL_MS);
    }

    async function fetchStatus(frm) {
        if (!frm || !frm.doc || !frm.doc.name) return snapshot(frm);
        const api = window.AlmdinaPlanWorkspaceAPI;
        if (!api || typeof api.searchStatus !== "function") return snapshot(frm);
        const ownerToken = capture(frm);
        const current = snapshot(frm);
        try {
            const payload = await api.searchStatus(frm.doc.name, current.previewId, current.jobId);
            if (!ownsCurrent(frm, ownerToken)) return snapshot(frm);
            const next = applyState(frm, payload || emptyState());
            if (ACTIVE.has(next.status)) schedulePoll(frm);
            else stopPolling(frm);
            return next;
        } catch (error) {
            console.debug("Cutting plan preview search status read failed", error);
            if (ownsCurrent(frm, ownerToken) && isActive(frm)) schedulePoll(frm);
            return snapshot(frm);
        }
    }

    async function waitForTerminal(frm, started) {
        applyState(frm, started || emptyState());
        bind(frm);
        if (!isActive(frm) && TERMINAL.has(snapshot(frm).status)) return snapshot(frm);
        schedulePoll(frm);
        const ownerToken = capture(frm);
        return new Promise((resolve) => {
            const onUpdate = (event) => {
                const detail = event && event.detail;
                if (!detail || detail.frm !== frm) return;
                if (!ownsCurrent(frm, ownerToken)) {
                    window.removeEventListener(LOCAL_EVENT, onUpdate);
                    resolve({ ...snapshot(frm), status: "idle" });
                    return;
                }
                const state = snapshot(frm);
                if (ACTIVE.has(state.status)) return;
                window.removeEventListener(LOCAL_EVENT, onUpdate);
                resolve(state);
            };
            window.addEventListener(LOCAL_EVENT, onUpdate);
            fetchStatus(frm).then((state) => {
                if (!ownsCurrent(frm, ownerToken) || !ACTIVE.has(state.status)) {
                    window.removeEventListener(LOCAL_EVENT, onUpdate);
                    resolve(ownsCurrent(frm, ownerToken) ? state : { ...state, status: "idle" });
                }
            });
        });
    }

    function onRealtime(payload) {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order" || !payload) return;
        if (String(payload.order_name || "") !== String(frm.doc && frm.doc.name || "")) return;
        const next = applyState(frm, payload);
        if (ACTIVE.has(next.status)) schedulePoll(frm);
        else stopPolling(frm);
    }

    function onRealtimeConnect() {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        if (!isActive(frm)) {
            fetchStatus(frm).catch(() => {});
            return;
        }
        fetchStatus(frm).catch(() => {});
    }

    function onBrowserOnline() {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        recover(frm).catch(() => {});
    }

    function bindRealtime() {
        if (window[LISTENER_KEY]) return;
        if (typeof window.addEventListener === "function") {
            window.addEventListener("online", onBrowserOnline);
        }
        if (!frappe.realtime || typeof frappe.realtime.on !== "function") {
            window[LISTENER_KEY] = true;
            return;
        }
        frappe.realtime.on(REALTIME_EVENT, onRealtime);
        frappe.realtime.on("connect", onRealtimeConnect);
        window[LISTENER_KEY] = true;
    }

    function bind(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return false;
        bindRealtime();
        const context = documentContext();
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, "plan-preview-search-job", () => {
                stopPolling(frm);
            });
        }
        if (isActive(frm)) schedulePoll(frm);
        return true;
    }

    async function recover(frm) {
        if (!frm || !frm.doc || !frm.doc.name) return snapshot(frm);
        bind(frm);
        return fetchStatus(frm);
    }

    window.AlmdinaPlanPreviewSearchJob = Object.freeze({
        REALTIME_EVENT,
        LOCAL_EVENT,
        snapshot,
        isActive,
        applyState,
        fetchStatus,
        waitForTerminal,
        recover,
        bind,
    });
})();
