(() => {
    "use strict";

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        let text = String(message == null ? "" : message);
        if (Array.isArray(replacements)) {
            replacements.forEach((value, index) => {
                text = text.split("{" + index + "}").join(String(value));
            });
        }
        return text;
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const root = typeof document !== "undefined" ? document.documentElement : null;
        const dir = root && root.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }


    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.LocalCheckpoint) return;

    const CHECKPOINT_EFFECT = "dco-local-recovery-checkpoint";
    const CLEANUP_EFFECT = "dco-local-recovery-cleanup";
    const ERROR_STATUS_CLEANUP_EFFECT = "dco-local-recovery-error-status-cleanup";
    const DISCOVERY_CLEANUP_EFFECT = "dco-new-recovery-discovery-cleanup";
    const WORKSPACE_SUBSCRIPTIONS_EFFECT = "dco-local-recovery-workspace-subscriptions";
    const INACTIVE_SAVE_ERROR = "recovery_document_inactive";
    const CLEAR_ATTEMPT_MAX_TRIES = 3;
    const states = new WeakMap();
    const unownedErrorStatuses = new WeakMap();
    const initializations = new WeakMap();
    const editInitializations = new WeakMap();
    const editRestoreInProgress = new WeakMap();
    const dialogs = new WeakMap();
    const observedSaves = new WeakMap();
    const observedSaveOperations = new WeakMap();
    const workspaceSubscriptions = new WeakMap();
    let draftRepository = null;
    let assetRepository = null;
    let persistenceRequested = false;

    function uuid() {
        const repo = repository();
        if (!repo || typeof repo.createIdentity !== "function") {
            throw new Error("Secure recovery identity generation is unavailable");
        }
        return repo.createIdentity();
    }

    function siteIdentity() {
        return String(
            frappe && frappe.boot && (frappe.boot.sitename || frappe.boot.site_name)
            || window.location && window.location.host
            || ""
        ).trim();
    }

    function userIdentity() {
        return String(frappe && frappe.session && frappe.session.user || "").trim();
    }

    function recoveryIdentity(draftId) {
        return {
            site: siteIdentity(),
            user: userIdentity(),
            target_doctype: "Door Cutting Order",
            draft_id: String(draftId || "").trim(),
        };
    }

    function repository() {
        if (draftRepository) return draftRepository;
        const factory = root.LocalDraftRepository;
        if (!factory || typeof factory.create !== "function") return null;
        try {
            draftRepository = factory.create();
            if (!persistenceRequested) {
                persistenceRequested = true;
                Promise.resolve(draftRepository.requestPersistence()).catch(() => false);
            }
            return draftRepository;
        } catch (error) {
            console.debug("DCO local recovery repository is unavailable", error);
            return null;
        }
    }

    function assets() {
        if (assetRepository) return assetRepository;
        const factory = root.LocalAssetRepository;
        if (!factory || typeof factory.create !== "function") return null;
        try {
            assetRepository = factory.create();
            return assetRepository;
        } catch (error) {
            console.debug("DCO local recovery asset repository is unavailable", error);
            return null;
        }
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function ownErrorStatusForGeneration(frm, element) {
        const context = documentContext();
        if (!frm || !element || !context || typeof context.registerCleanup !== "function") return false;
        let owner = unownedErrorStatuses.get(frm);
        if (owner) {
            owner.element = element;
            return true;
        }
        owner = { element };
        unownedErrorStatuses.set(frm, owner);
        const registered = context.registerCleanup(frm, ERROR_STATUS_CLEANUP_EFFECT, () => {
            if (owner.element && typeof owner.element.remove === "function") owner.element.remove();
            if (unownedErrorStatuses.get(frm) === owner) unownedErrorStatuses.delete(frm);
        });
        if (registered === false) {
            unownedErrorStatuses.delete(frm);
            return false;
        }
        return true;
    }

    function activeDocumentGuard(frm) {
        const context = documentContext();
        const token = context && typeof context.capture === "function"
            ? context.capture(frm)
            : null;
        return documentTokenGuard(frm, token);
    }

    function documentTokenGuard(frm, token) {
        const context = documentContext();
        return () => {
            if (context && typeof context.isCurrent === "function") {
                return context.isCurrent(frm, token);
            }
            if (
                context
                && typeof context.isSameDocument === "function"
                && !context.isSameDocument(frm, token)
            ) return false;
            return !window.cur_frm || window.cur_frm === frm;
        };
    }

    function editRestoreOwnsDocument(frm) {
        return Boolean(editRestoreInProgress.get(frm)?.isCurrent());
    }

    function isHydratingEdit(frm) {
        return editRestoreOwnsDocument(frm)
            && currentState(frm)?.session.snapshot().state === root.CheckpointSession.STATES.RESTORING;
    }

    function abortInactiveSave() {
        const error = new Error("DCO Save was cancelled after leaving its source form");
        error.code = INACTIVE_SAVE_ERROR;
        throw error;
    }

    function quarantineExternalRevision(state, sourceCode, persistedRevision = null) {
        if (!state) return false;
        state.externalRevisionConflict = Object.freeze({
            code: "external_revision_conflict",
            source_code: String(sourceCode || "stale_revision"),
            persisted_revision: persistedRevision !== null
                && persistedRevision !== ""
                && Number.isInteger(Number(persistedRevision))
                ? Number(persistedRevision)
                : null,
        });
        return true;
    }

    async function clearProvenSaveAttempt(state, attemptedAt) {
        const expectedAttempt = String(attemptedAt || "").trim();
        if (!state || !state.session || !expectedAttempt) return false;
        const snapshot = state.session.snapshot();
        if (
            snapshot.state !== root.CheckpointSession.STATES.DISPOSED
            && snapshot.official_save_attempted_at === expectedAttempt
        ) {
            const resumed = await state.session.resumeAfterProvenFailure();
            if (resumed) return true;
        }
        const repo = repository();
        if (!repo || typeof repo.read !== "function" || typeof repo.setOfficialSaveState !== "function") {
            return false;
        }
        const identity = state.session.identity();
        for (let attempt = 0; attempt < CLEAR_ATTEMPT_MAX_TRIES; attempt += 1) {
            const current = await repo.read(identity);
            if (!current || current.ok !== true) return false;
            if (!current.value) return true;
            if (
                current.value.official_save_state !== "PENDING_RECONCILIATION"
                || current.value.official_save_attempted_at !== expectedAttempt
            ) return false;
            const result = await repo.setOfficialSaveState(
                identity,
                "ACTIVE",
                current.value.recovery_revision,
                expectedAttempt
            );
            if (
                result
                && (
                    result.ok === true
                    || (result.error && result.error.code === "draft_not_found")
                )
            ) {
                const snapshotAfterCas = state.session.snapshot();
                if (
                    result.ok === true
                    && snapshotAfterCas.state !== root.CheckpointSession.STATES.DISPOSED
                    && typeof state.session.adoptPersistedOfficialSaveState === "function"
                ) {
                    if (
                        Number(result.value && result.value.recovery_revision)
                        !== Number(snapshotAfterCas.recovery_revision)
                    ) {
                        quarantineExternalRevision(
                            state,
                            "stale_revision",
                            result.value && result.value.recovery_revision
                        );
                        return true;
                    }
                    return state.session.adoptPersistedOfficialSaveState(
                        result.value,
                        expectedAttempt
                    );
                }
                return true;
            }
            if (!result || !result.error || result.error.code !== "stale_revision") return false;
        }
        return false;
    }

    function isNew(frm) {
        return Boolean(frm && typeof frm.is_new === "function" && frm.is_new());
    }

    function isEditSessionActive(frm) {
        const owner = window.AlmdinaOrderRevisionUX;
        return Boolean(
            owner
            && typeof owner.isEditSessionActive === "function"
            && owner.isEditSessionActive(frm)
        );
    }

    function isEligible(frm, dirtyScope = "DCO") {
        const scope = String(dirtyScope || "DCO").toUpperCase();
        const hasDocument = Boolean(
            frm
            && frm.doc
            && frm.doctype === "Door Cutting Order"
        );
        if (!hasDocument) return false;
        if (["PLAN", "COST", "SPECIAL_SHAPE"].includes(scope)) return !isNew(frm);
        return Boolean(
            isNew(frm) || (isEditSessionActive(frm) && (!root.EditRecovery || editRecoveryPermission(frm)))
        );
    }

    function rowNeedsRecoveryKey(row, mode) {
        if (mode === "NEW") return true;
        const name = String(row && row.name || "").trim();
        return !name || Boolean(row && row.__islocal) || /^new-/i.test(name);
    }

    function pieceKey(state, row) {
        if (!rowNeedsRecoveryKey(row, state.mode)) return String(row.name).trim();
        if (!state.pieceKeys.has(row)) state.pieceKeys.set(row, uuid());
        return state.pieceKeys.get(row);
    }

    function currentState(frm) {
        const state = states.get(frm);
        const context = documentContext();
        if (!state || !context || typeof context.isSameDocument !== "function") return state || null;
        if (context.isSameDocument(frm, state.documentToken)) return state;
        if (state.departureFlush) return null;
        state.session.dispose();
        if (state.statusElement) state.statusElement.remove();
        states.delete(frm);
        return null;
    }

    function domNode(value) {
        if (value && value.nodeType === 1) return value;
        if (value && typeof value.get === "function") return value.get(0) || null;
        return value && value[0] && value[0].nodeType === 1 ? value[0] : null;
    }

    function checkpointStatusText(snapshot) {
        if (snapshot?.mode === "EDIT" && snapshot.state === "LOCAL_SAVED") {
            return translate("A recovery copy is saved on this device.");
        }
        const messages = {
            DIRTY: "Changes have not been saved locally yet.",
            LOCAL_SAVING: "Saving a local recovery copy…",
            LOCAL_SAVED: "A local recovery copy is saved; the order has not been officially saved on the server.",
            OFFICIAL_SAVING: "Saving the order officially on the server…",
            PENDING_RECONCILIATION: "The official save was sent. Its result is being verified before recovery can continue.",
            RESTORING: "Restoring the local draft…",
            COMPLETED: "The order was officially saved.",
            ERROR: "Could not save the local recovery copy. Keep this page open until the draft is resolved.",
        };
        return translate(messages[String(snapshot && snapshot.state || "")] || "");
    }

    function shouldPaintRecoveryStatus(previousState, snapshot) {
        const next = String(snapshot && snapshot.state || "");
        return !(
            previousState === "LOCAL_SAVED"
            && (next === "DIRTY" || next === "LOCAL_SAVING")
            && String(snapshot && snapshot.dirty_scope || "") === "PLAN"
        );
    }

    const TOAST_ICONS = {
        success: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M6.2 11.2 2.9 7.9l1.1-1.1 2.2 2.2 5-5 1.1 1.1z"/></svg>',
        info: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM7.2 7.2h1.6V12H7.2zm0-3.1h1.6v1.6H7.2z"/></svg>',
        danger: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 1.6 15 14.2H1L8 1.6zm-.8 4.8h1.6v3.6H7.2zm0 4.6h1.6V13H7.2z"/></svg>',
    };
    const TOAST_CLOSE_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3.2 2.3 8 7.1l4.8-4.8 1 1L9 8.1l4.8 4.8-1 1L8 9.1l-4.8 4.8-1-1L7 8.1 2.2 3.3z"/></svg>';

    function toastTone(stateName) {
        if (stateName === "ERROR") return "danger";
        if (stateName === "LOCAL_SAVED") return "success";
        return "info";
    }

    const unownedStatusNotices = new WeakMap();

    function statusNotice(frm, sessionState) {
        if (sessionState) {
            if (!sessionState.statusNotice) sessionState.statusNotice = {};
            return sessionState.statusNotice;
        }
        let notice = frm ? unownedStatusNotices.get(frm) : null;
        if (!notice) {
            notice = {};
            if (frm) unownedStatusNotices.set(frm, notice);
        }
        return notice;
    }

    function recoveryToastHost(frm) {
        const pageRoot = domNode(frm && frm.page && frm.page.wrapper);
        const formRoot = domNode(frm && (frm.$wrapper || frm.wrapper));
        const pageHead = pageRoot && typeof pageRoot.querySelector === "function"
            ? pageRoot.querySelector(".page-head")
            : null;
        const anchor = pageHead
            || (formRoot && formRoot.classList && formRoot.classList.contains("page-head") ? formRoot : null);
        const parent = anchor && anchor.parentNode ? anchor.parentNode : (formRoot || pageRoot);
        return { parent, anchor };
    }

    function buildRecoveryToast(element) {
        if (!element || element.dataset.recoveryBuilt === "1") return element;
        const icon = document.createElement("span");
        icon.className = "dco-recovery-toast__icon";
        icon.setAttribute("aria-hidden", "true");
        const message = document.createElement("span");
        message.className = "dco-recovery-toast__message";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "dco-recovery-toast__close";
        close.innerHTML = TOAST_CLOSE_ICON;
        element.appendChild(icon);
        element.appendChild(message);
        element.appendChild(close);
        element.dataset.recoveryBuilt = "1";
        return element;
    }

    function paintRecoveryToast(element, spec) {
        const tone = toastTone(spec.stateName);
        element.hidden = false;
        element.dataset.recoveryConcealed = "0";
        element.dataset.recoveryFinished = "0";
        element.dataset.recoveryState = spec.stateName;
        element.dataset.recoveryMessage = spec.message;
        element.className = "dco-recovery-status dco-recovery-toast dco-recovery-toast--" + tone + " dco-recovery-toast--in";
        element.setAttribute("role", spec.stateName === "ERROR" ? "alert" : "status");
        element.setAttribute("aria-live", spec.stateName === "ERROR" ? "assertive" : "polite");
        element.dir = uiDirection();
        if (element.style) {
            element.style.position = "fixed";
            element.style.left = "50%";
            element.style.right = "auto";
            element.style.transform = "translateX(-50%)";
            element.style.margin = "0";
            element.style.zIndex = "40";
            element.style.maxWidth = "min(420px, calc(100vw - 32px))";
        }
        const icon = element.querySelector(".dco-recovery-toast__icon");
        const message = element.querySelector(".dco-recovery-toast__message");
        const close = element.querySelector(".dco-recovery-toast__close");
        if (icon) icon.innerHTML = TOAST_ICONS[tone];
        if (message) message.textContent = spec.message;
        if (close) close.setAttribute("aria-label", translate("Close"));
        const toast = window.AlmdinaDcoRecoveryToast;
        if (toast && typeof toast.attach === "function") {
            toast.attach(element, {
                persistent: spec.stateName === "ERROR",
                restart: true,
                anchor: spec.anchor,
                onDismiss: spec.onDismiss,
            });
        }
        return element;
    }

    function renderCheckpointStatus(frm, state, snapshot) {
        const message = checkpointStatusText(snapshot);
        const next = String(snapshot && snapshot.state || "");
        const sessionState = state || currentState(frm);
        const notice = statusNotice(frm, sessionState);
        let element = sessionState && sessionState.statusElement;
        if (!element || !element.isConnected) {
            const located = recoveryToastHost(frm);
            element = located.parent && typeof located.parent.querySelector === "function"
                ? located.parent.querySelector(".dco-recovery-status")
                : null;
            if (element && !element.isConnected) element = null;
        }
        const connected = Boolean(element && element.isConnected);
        if (!message) {
            if (connected) element.hidden = true;
            if (notice) notice.visible = false;
            return connected ? element : false;
        }
        const repeated = connected
            && notice
            && notice.state === next
            && notice.message === message
            && (notice.visible || notice.dismissed);
        if (repeated && next !== "ERROR") return element;
        if (repeated && next === "ERROR" && notice.visible) return element;
        if (
            notice
            && notice.successSettled
            && !notice.failedSince
            && (next === "DIRTY" || next === "LOCAL_SAVING" || next === "LOCAL_SAVED")
        ) return connected ? element : false;
        const located = recoveryToastHost(frm);
        if (!located.parent || typeof document.createElement !== "function") {
            if (next === "ERROR" && typeof frappe.show_alert === "function") {
                frappe.show_alert({ message, indicator: "red" });
            }
            return false;
        }
        if (!connected) {
            element = document.createElement("div");
            buildRecoveryToast(element);
            located.parent.appendChild(element);
        } else {
            buildRecoveryToast(element);
        }
        paintRecoveryToast(element, {
            stateName: next,
            message,
            anchor: located.anchor,
            onDismiss: () => {
                notice.visible = false;
                notice.dismissed = true;
            },
        });
        if (sessionState) sessionState.statusElement = element;
        else if (next === "ERROR") ownErrorStatusForGeneration(frm, element);
        notice.state = next;
        notice.message = message;
        notice.visible = true;
        notice.dismissed = false;
        if (next === "ERROR") notice.failedSince = true;
        if (next === "LOCAL_SAVED") {
            notice.successSettled = true;
            notice.failedSince = false;
        }
        return element;
    }

    async function workspaceProjection(frm, state, dirtyScope) {
        const projection = root.Projection;
        const repo = repository();
        if (!projection || !repo) throw new Error("Recovery projection infrastructure is unavailable");
        if (currentState(frm) !== state
            || state.session.identity().site !== siteIdentity()
            || state.session.identity().user !== userIdentity()) {
            throw new Error("The source document or actor for the checkpoint changed");
        }
        if (state.mode === "EDIT" && dirtyScope === "DCO" && root.EditRecovery && !editRecoveryPermission(frm)) {
            throw new Error("Current edit permission is required to capture order edits");
        }
        const dco = projection.createDcoInput(frm.doc, {
            pieceKey: (row) => pieceKey(state, row),
        });
        let planWorkspaceDraft = null;
        let costWorkspaceDraft = null;
        if (dirtyScope === "PLAN") {
            const owner = window.AlmdinaPlanWorkspaceState;
            const snapshot = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
            const baseline = snapshot && snapshot.baseline || {};
            const activePlan = owner && typeof owner.activePlan === "function"
                ? owner.activePlan(frm, "System")
                : null;
            const normalizedSettingsHash = await repo.hashCanonical(
                Object.fromEntries(projection.PLAN_DRAFT_FIELDS.map((key) => [key, baseline[key]]))
            );
            planWorkspaceDraft = projection.createPlanWorkspaceDraft(snapshot, {
                plan_name: activePlan && activePlan.name || null,
                plan_modified: activePlan && activePlan.modified || null,
                normalized_settings_hash: normalizedSettingsHash,
            });
        }
        if (dirtyScope === "COST") {
            const owner = window.AlmdinaCostWorkspaceState;
            const snapshot = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
            const baseline = snapshot && snapshot.baseline || {};
            const normalizedSettingsHash = await repo.hashCanonical(
                Object.fromEntries(projection.COST_DRAFT_FIELDS.map((key) => [key, baseline[key]]))
            );
            costWorkspaceDraft = projection.createCostWorkspaceDraft(snapshot, {
                cutting_plan: snapshot && snapshot.data && snapshot.data.cutting_plan || null,
                normalized_settings_hash: normalizedSettingsHash,
            });
        }
        return {
            payload: projection.createPayload({
                dco,
                dirtyScope,
                planWorkspaceDraft,
                costWorkspaceDraft,
            }),
            asset_refs: [],
        };
    }

    function createState(frm, options = {}) {
        const context = documentContext();
        const repo = repository();
        const factory = root.CheckpointSession;
        if (repo && (!context || !factory || typeof factory.create !== "function")) return null;
        if (!repo) {
            renderCheckpointStatus(frm, null, { state: "ERROR" });
            return null;
        }
        if (!context || !factory || typeof factory.create !== "function") return null;
        const token = context.capture(frm);
        if (!token) return null;
        const recovered = options.record || null;
        const mode = recovered ? String(recovered.mode || "NEW") : (isNew(frm) ? "NEW" : "EDIT");
        const modified = mode === "EDIT" ? String(frm.doc.modified || "").trim() : null;
        if (mode === "EDIT" && !modified) return null;
        const state = {
            mode,
            documentToken: token,
            pieceKeys: new WeakMap(),
            saveWasNew: false,
            externalRevisionConflict: null,
            restored: Boolean(recovered),
            session: null,
        };
        try {
            const draftId = recovered ? String(recovered.draft_id) : uuid();
            state.session = factory.create({
                repository: repo,
                site: siteIdentity(),
                user: userIdentity(),
                mode,
                draftId,
                tabSessionId: uuid(),
                targetName: mode === "EDIT" ? String(frm.doc.name || "").trim() : null,
                sessionOriginModified: mode === "EDIT"
                    ? String(recovered && recovered.session_origin_modified || modified)
                    : null,
                expectedServerModified: mode === "EDIT"
                    ? String(recovered && recovered.expected_server_modified || modified)
                    : null,
                recoveryRevision: recovered ? Number(recovered.recovery_revision) : 0,
                savedRevision: recovered ? Number(recovered.recovery_revision) : 0,
                dirtyScope: recovered ? recovered.dirty_scope : null,
                officialSaveState: recovered
                    ? String(recovered.official_save_state || "ACTIVE")
                    : "ACTIVE",
                officialSaveAttemptedAt: recovered
                    ? recovered.official_save_attempted_at || null
                    : null,
                officialSaveAttemptRevision: recovered
                    && recovered.official_save_attempt_revision != null
                    ? Number(recovered.official_save_attempt_revision)
                    : (
                        recovered
                        && String(recovered.official_save_state || "") === "PENDING_RECONCILIATION"
                            ? Number(recovered.recovery_revision)
                            : null
                    ),
                capture: ({ dirtyScope }) => workspaceProjection(frm, state, dirtyScope),
                onStateChange: (snapshot) => {
                    if (typeof context.isSameDocument === "function"
                        && !context.isSameDocument(frm, state.documentToken)) return;
                    const previous = state.statusElement && state.statusElement.dataset.recoveryState;
                    if (!shouldPaintRecoveryStatus(previous, snapshot)) return;
                    renderCheckpointStatus(frm, state, snapshot);
                    if (snapshot.state === factory.STATES.ERROR) {
                        console.debug("DCO local recovery checkpoint failed safely", snapshot.error);
                    }
                },
            });
            if (mode === "NEW") frm.doc.recovery_creation_token = draftId;
        } catch (error) {
            console.debug("DCO local recovery session is unavailable", error);
            return null;
        }
        states.set(frm, state);
        if (typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, CLEANUP_EFFECT, () => {
                if (state.departureFlush) return;
                const active = states.get(frm);
                if (state.statusElement) state.statusElement.remove();
                state.session.dispose();
                if (active !== state) return;
                states.delete(frm);
                if (state.mode === "NEW") {
                    const dialog = dialogs.get(frm);
                    if (dialog && typeof dialog.hide === "function") dialog.hide();
                    dialogs.delete(frm);
                    initializations.delete(frm);
                }
                restoreSaveObserver(frm);
            });
        }
        if (mode === "NEW" || root.EditRecovery) installSaveObserver(frm);
        return state;
    }

    function ensureState(frm, dirtyScope = "DCO") {
        const current = currentState(frm);
        if (current) return current;
        if (!isEligible(frm, dirtyScope)) return null;
        if (isNew(frm) && initializations.has(frm)) return null;
        return createState(frm);
    }

    function releaseEditState(frm, state) {
        if (states.get(frm) !== state) return;
        states.delete(frm);
        state.statusElement?.remove();
        restoreSaveObserver(frm);
        state.session.dispose();
    }

    async function beforeEditCancel(frm) {
        const state = currentState(frm);
        if (state?.mode !== "EDIT") return true;
        if (editRestoreOwnsDocument(frm)) return false;
        const isCurrent = activeDocumentGuard(frm);
        const result = await flushState(frm, state);
        if (!isCurrent() || states.get(frm) !== state) return false;
        if (!result?.ok) {
            const discard = await new Promise(resolve => {
                if (!frappe.confirm) return resolve(false);
                frappe.confirm(translate("The latest changes could not be saved locally. Discard the current form changes and keep any previous local draft?"),
                    () => resolve(true), () => resolve(false));
            });
            if (!discard || !isCurrent() || states.get(frm) !== state) return false;
        }
        releaseEditState(frm, state);
        return true;
    }

    function escapeHtml(value) {
        const text = String(value == null ? "" : value);
        if (frappe.utils && typeof frappe.utils.escape_html === "function") {
            return frappe.utils.escape_html(text);
        }
        return text.replace(/[&<>"']/g, (character) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        })[character]);
    }

    function uiButton(options) {
        const ui = window.AlmdinaUi;
        if (!ui || typeof ui.button !== "function") {
            throw new Error("AlmdinaUi.button is required for DCO recovery actions");
        }
        return ui.button(options);
    }

    function userTimestamp(value) {
        if (frappe.datetime && typeof frappe.datetime.str_to_user === "function") {
            return frappe.datetime.str_to_user(value);
        }
        const language = window.AlmdinaLocale?.currentLanguage?.() || (uiDirection() === "rtl" ? "ar" : "en");
        try { return new Date(value).toLocaleString(language); } catch (error) { return String(value || ""); }
    }

    function showRecoveryError(message) {
        if (typeof frappe.msgprint !== "function") return;
        frappe.msgprint({
            title: translate("Could not restore the draft"),
            message: String(message || translate("The local draft could not be read safely. You can start a new order.")),
            indicator: "red",
        });
    }

    function translateEditRecoveryError(error) {
        const messages = {
            invalid_edit_draft: "The selected local edit draft is invalid.",
            dependency_unavailable: "Local recovery is unavailable.",
            version_conflict: "The server order changed. The local draft was retained and was not applied.",
            row_identity_conflict: "The local draft contains conflicting piece identities.",
            invalid_edit_document: "The current order rows are unavailable for recovery.",
            version_check_unavailable: "The current server order version could not be verified.",
            storage_unavailable: "The selected local draft could not be verified.",
            stale_document: "The order changed before the local draft could be restored.",
            dirty_document: "Save or cancel the current form changes before restoring the draft.",
            stale_revision: "The local draft changed in another tab. Reopen the order before restoring it.",
            stale_session: "The order edit session changed before the local draft could be restored.",
            permission_denied: "Current order edit permission is required to restore this draft.",
            production_locked: "This order is no longer an editable draft. Its local draft was kept.",
            session_unavailable: "The current order edit session could not be started.",
            restore_unavailable: "Local edit recovery is unavailable.",
        };
        return translate(messages[String(error && error.code || "")] || "Could not restore the local edit draft.");
    }

    async function rebuildDerivedUi(frm) {
        const rebuilders = [
            [window.AlmdinaDoorCuttingFastEntry, "render"],
            [window.AlmdinaFastEntryKeyboardUX, "install"],
            [window.AlmdinaTablePerformanceUX, "refreshAll"],
            [window.AlmdinaMeasurementToolbarUX, "polish"],
        ];
        for (const [owner, method] of rebuilders) {
            if (!owner || typeof owner[method] !== "function") continue;
            try { await owner[method](frm); } catch (error) {
                console.debug(`DCO recovered UI owner failed safely: ${method}`, error);
            }
        }
    }

    function cloneHydrationValue(value) {
        if (value === undefined) return undefined;
        const clone = typeof window.structuredClone === "function"
            ? window.structuredClone.bind(window)
            : (typeof structuredClone === "function" ? structuredClone : null);
        if (clone) {
            try { return clone(value); } catch (error) { /* fall back to JSON-safe form data */ }
        }
        return JSON.parse(JSON.stringify(value));
    }

    function captureHydrationSnapshot(frm) {
        const doc = frm && frm.doc || {};
        const headers = Object.create(null);
        root.Projection.HEADER_FIELDS.forEach((fieldname) => {
            const present = Object.prototype.hasOwnProperty.call(doc, fieldname);
            headers[fieldname] = Object.freeze({
                present,
                value: present ? cloneHydrationValue(doc[fieldname]) : undefined,
            });
        });
        const technical = Object.create(null);
        ["recovery_creation_token", "__unsaved"].forEach((fieldname) => {
            const present = Object.prototype.hasOwnProperty.call(doc, fieldname);
            technical[fieldname] = Object.freeze({
                present,
                value: present ? cloneHydrationValue(doc[fieldname]) : undefined,
            });
        });
        return Object.freeze({
            headers,
            technical,
            pieces: Array.isArray(doc.pieces)
                ? doc.pieces.map((row) => cloneHydrationValue(row))
                : [],
        });
    }

    function restoreHydrationSnapshot(frm, snapshot) {
        if (!frm || !frm.doc || !snapshot) return false;
        const doc = frm.doc;
        Object.entries(snapshot.headers || {}).forEach(([fieldname, entry]) => {
            if (entry && entry.present) doc[fieldname] = cloneHydrationValue(entry.value);
            else delete doc[fieldname];
        });
        Object.entries(snapshot.technical || {}).forEach(([fieldname, entry]) => {
            if (entry && entry.present) doc[fieldname] = cloneHydrationValue(entry.value);
            else delete doc[fieldname];
        });
        try {
            if (frappe.model && typeof frappe.model.clear_table === "function") {
                frappe.model.clear_table(doc, "pieces");
            }
        } catch (error) {
            console.debug("DCO failed hydration partial rows could not be cleared through Frappe", error);
        }
        const restoredPieces = (snapshot.pieces || []).map((row) => cloneHydrationValue(row));
        doc.pieces = restoredPieces;
        const localRegistry = typeof locals !== "undefined" ? locals : window.locals;
        if (localRegistry && typeof localRegistry === "object") {
            restoredPieces.forEach((row) => {
                const doctype = String(row && row.doctype || "").trim();
                const name = String(row && row.name || "").trim();
                if (!doctype || !name) return;
                localRegistry[doctype] = localRegistry[doctype] || {};
                localRegistry[doctype][name] = row;
            });
        }
        try {
            if (typeof frm.refresh_fields === "function") {
                frm.refresh_fields(root.Projection.HEADER_FIELDS);
            }
            if (typeof frm.refresh_field === "function") frm.refresh_field("pieces");
        } catch (error) {
            console.debug("DCO pre-hydration form was restored but refresh failed safely", error);
        }
        return true;
    }

    async function hydrateNewProjection(frm, state, dco, isCurrent = () => true) {
        if (!isCurrent()) return false;
        root.Projection.HEADER_FIELDS.forEach((fieldname) => {
            if (Object.prototype.hasOwnProperty.call(dco, fieldname)) {
                frm.doc[fieldname] = dco[fieldname];
            }
        });
        frappe.model.clear_table(frm.doc, "pieces");
        dco.pieces.forEach((piece, index) => {
            const row = frappe.model.add_child(
                frm.doc,
                "Door Cutting Order Detail",
                "pieces"
            );
            root.Projection.PIECE_FIELDS.forEach((fieldname) => {
                if (Object.prototype.hasOwnProperty.call(piece, fieldname)) {
                    row[fieldname] = piece[fieldname];
                }
            });
            row.idx = index + 1;
            row.piece_no = index + 1;
            state.pieceKeys.set(row, String(piece.piece_key));
        });
        if (typeof frm.refresh_fields === "function") {
            frm.refresh_fields(root.Projection.HEADER_FIELDS);
        }
        if (typeof frm.refresh_field === "function") frm.refresh_field("pieces");
        await rebuildDerivedUi(frm);
        if (!isCurrent()) return false;
        if (typeof frm.dirty === "function") frm.dirty();
        return true;
    }

    async function cleanupConfirmedNewDraft(frm, state, permanentName, options = {}) {
        if (typeof options.isCurrent === "function" && !options.isCurrent()) {
            return { ok: false, cancelled: true };
        }
        const snapshot = state.session.snapshot();
        const expectedRevision = options.expectedRevision == null
            ? snapshot.recovery_revision
            : Number(options.expectedRevision);
        const expectedAttemptedAt = Object.prototype.hasOwnProperty.call(
            options,
            "expectedAttemptedAt"
        )
            ? options.expectedAttemptedAt
            : snapshot.official_save_attempted_at;
        state.session.complete();
        const result = await repository().delete(
            state.session.identity(),
            expectedRevision,
            expectedAttemptedAt
        );
        if (!result || result.ok !== true) {
            console.debug("Confirmed DCO recovery cleanup remains pending", result && result.error);
        }
        state.session.dispose();
        if (states.get(frm) === state) {
            states.delete(frm);
            restoreSaveObserver(frm);
            const dialog = dialogs.get(frm);
            if (dialog && typeof dialog.hide === "function") dialog.hide();
            dialogs.delete(frm);
        }
        const mayRoute = typeof options.isCurrent !== "function" || options.isCurrent();
        if (permanentName && mayRoute && typeof frappe.set_route === "function") {
            frappe.set_route("Form", "Door Cutting Order", permanentName);
        }
        return result;
    }

    async function reconcileRecord(record) {
        const api = root.ServerReconciliation;
        if (!api || typeof api.reconcileNewCreation !== "function") {
            throw new Error("Server reconciliation is unavailable");
        }
        return api.reconcileNewCreation(record.draft_id);
    }

    function discardFailedHydration(frm, state, hydrationSnapshot = null) {
        const draftId = state.session.snapshot().draft_id;
        state.session.dispose();
        if (states.get(frm) !== state) return;
        states.delete(frm);
        restoreSaveObserver(frm);
        if (hydrationSnapshot && restoreHydrationSnapshot(frm, hydrationSnapshot)) return;
        if (frm.doc && frm.doc.recovery_creation_token === draftId) {
            frm.doc.recovery_creation_token = null;
        }
    }

    async function continueDraft(frm, record) {
        const repo = repository();
        const isCurrent = activeDocumentGuard(frm);
        let selected = record;
        if (record.official_save_state === "PENDING_RECONCILIATION") {
            const reconciliation = await reconcileRecord(record);
            if (!isCurrent()) return { cancelled: true };
            if (reconciliation.status === "CREATED") {
                const temporary = createState(frm, { record });
                if (!temporary) throw new Error("Recovery session is unavailable");
                const attemptRevision = record.official_save_attempt_revision != null
                    ? Number(record.official_save_attempt_revision)
                    : Number(record.recovery_revision);
                await cleanupConfirmedNewDraft(
                    frm,
                    temporary,
                    reconciliation.door_cutting_order,
                    {
                        isCurrent,
                        expectedRevision: attemptRevision,
                        expectedAttemptedAt: record.official_save_attempted_at,
                    }
                );
                return { reconciled: true };
            }
            const resumed = await repo.setOfficialSaveState(
                recoveryIdentity(record.draft_id),
                "ACTIVE",
                record.recovery_revision,
                record.official_save_attempted_at
            );
            if (!resumed || resumed.ok !== true) {
                throw new Error(translate("Could not confirm that the draft is ready to continue."));
            }
            if (!isCurrent()) return { cancelled: true };
            selected = resumed.value;
        }
        if (!isCurrent()) return { cancelled: true };
        const hydrationSnapshot = captureHydrationSnapshot(frm);
        const state = createState(frm, { record: selected });
        if (!state) throw new Error("Recovery session is unavailable");
        let hydration;
        try {
            hydration = await root.NewRecovery.hydrate(selected, {
                session: state.session,
                hydrationPort: (dco) => hydrateNewProjection(frm, state, dco, isCurrent),
            });
        } catch (error) {
            discardFailedHydration(frm, state, hydrationSnapshot);
            throw error;
        }
        if (!hydration.restored || !isCurrent()) {
            discardFailedHydration(frm, state, hydrationSnapshot);
            return { cancelled: true };
        }
        const dialog = dialogs.get(frm);
        if (dialog && typeof dialog.hide === "function") dialog.hide();
        dialogs.delete(frm);
        return { reconciled: false, state };
    }

    function meaningful(summary) {
        return Boolean(
            summary.piece_count
            || summary.customer
            || summary.board_description
            || summary.edge_color
            || summary.has_special_piece
        );
    }

    function discoveryHtml(summaries) {
        const cards = summaries.map((summary) => `
            <article class="dco-recovery-card" data-draft-id="${escapeHtml(summary.draft_id)}">
                <div class="dco-recovery-card__title">${escapeHtml(translate("Unsaved local draft"))}</div>
                <div><strong>${escapeHtml(translate("Last update:"))}</strong> ${escapeHtml(userTimestamp(summary.captured_at))}</div>
                <div><strong>${escapeHtml(translate("Customer:"))}</strong> ${escapeHtml(summary.customer || translate("Unspecified"))}</div>
                <div><strong>${escapeHtml(translate("Measurements:"))}</strong> ${summary.piece_count}</div>
                <div><strong>${escapeHtml(translate("Board:"))}</strong> ${escapeHtml(summary.board_description || translate("Unspecified"))}</div>
                <div><strong>${escapeHtml(translate("Edge color:"))}</strong> ${escapeHtml(summary.edge_color || translate("Unspecified"))}</div>
                ${summary.has_special_piece ? `<div class="text-warning">${escapeHtml(translate("Includes special door data"))}</div>` : ""}
                <div class="dco-recovery-card__actions almdina-ui">
                    ${uiButton({
                        label: translate("Continue the order"),
                        variant: "primary",
                        size: "btn-sm",
                        attrs: { "data-recovery-action": "continue" },
                    })}
                    ${uiButton({
                        label: translate("Delete the draft"),
                        variant: "danger",
                        size: "btn-sm",
                        attrs: { "data-recovery-action": "delete" },
                    })}
                </div>
            </article>
        `).join("");
        return `
            <div class="dco-recovery-intro">
                ${translate("This data is an unofficial local draft. A formal order is created only when you press Save after continuing.")}
            </div>
            <div class="dco-recovery-list">${cards}</div>
            <div class="almdina-ui">
                ${uiButton({
                    label: translate("Start a new order"),
                    variant: "secondary",
                    className: "dco-recovery-new",
                    attrs: { "data-recovery-action": "new" },
                })}
            </div>
        `;
    }

    function showDiscoveryDialog(frm, records, rejected, initialization) {
        const recovery = root.NewRecovery;
        const summaries = [];
        const accepted = new Map();
        records.forEach((record) => {
            try {
                const summary = recovery.summarize(record);
                summaries.push(summary);
                accepted.set(summary.draft_id, record);
            } catch (error) {
                rejected.push({ draft_id: String(record.draft_id || ""), code: String(error.code || "invalid_new_draft") });
            }
        });
        if (rejected.length) {
            showRecoveryError(translate("A damaged or incompatible local draft was ignored without applying any of it."));
        }
        if (!summaries.length) {
            initializations.delete(frm);
            const state = createState(frm);
            if (initialization.pendingDirty && state) markDirty(frm, "DCO");
            return null;
        }
        const displayedDraftIds = new Set(summaries.map((summary) => summary.draft_id));
        const dialog = new frappe.ui.Dialog({
            title: translate("Restore an incomplete cutting order"),
            static: true,
            fields: [{ fieldtype: "HTML", fieldname: "recovery_drafts", options: discoveryHtml(summaries) }],
        });
        dialogs.set(frm, dialog);
        dialog.show();
        if (dialog.$wrapper && typeof dialog.$wrapper.attr === "function") {
            dialog.$wrapper.attr("dir", uiDirection());
        }
        const wrapper = dialog.$wrapper && typeof dialog.$wrapper.get === "function"
            ? dialog.$wrapper.get(0)
            : dialog.$wrapper;
        if (!wrapper || typeof wrapper.addEventListener !== "function") return dialog;
        const context = documentContext();
        const ownsDiscovery = () => {
            if (initializations.get(frm) !== initialization || dialogs.get(frm) !== dialog) return false;
            const token = initialization.documentToken;
            if (!context || !token) return true;
            if (typeof context.isCurrent === "function") return context.isCurrent(frm, token);
            return typeof context.isSameDocument !== "function" || context.isSameDocument(frm, token);
        };
        if (typeof wrapper.querySelector === "function") {
            const close = wrapper.querySelector(".modal-header .btn-modal-close, .modal-header .close");
            if (close) close.hidden = true;
        }
        let actionInFlight = false;
        const frozenCards = new Set();
        const setDiscoveryActionsDisabled = (disabled) => {
            if (typeof wrapper.querySelectorAll !== "function") return;
            wrapper.querySelectorAll("[data-recovery-action]").forEach((actionButton) => {
                actionButton.disabled = disabled;
            });
        };
        const setCardActionsDisabled = (card, clickedButton, disabled) => {
            if (clickedButton) clickedButton.disabled = disabled;
            if (!card || typeof card.querySelectorAll !== "function") return;
            card.querySelectorAll("[data-recovery-action]").forEach((actionButton) => {
                actionButton.disabled = disabled;
            });
        };
        const beginDiscoveryAction = (card, button) => {
            if (actionInFlight || !ownsDiscovery()) return false;
            actionInFlight = true;
            setDiscoveryActionsDisabled(true);
            setCardActionsDisabled(card, button, true);
            return true;
        };
        const releaseDiscoveryAction = (card, button) => {
            actionInFlight = false;
            setDiscoveryActionsDisabled(false);
            setCardActionsDisabled(card, button, false);
            frozenCards.forEach((frozenCard) => setCardActionsDisabled(frozenCard, null, true));
        };
        const freezeCardActions = (card, button) => {
            frozenCards.add(card);
            setCardActionsDisabled(card, button, true);
        };
        wrapper.addEventListener("click", (event) => {
            const button = event.target.closest("[data-recovery-action]");
            if (!button || button.disabled) return;
            const action = button.dataset.recoveryAction;
            if (action === "new") {
                if (!beginDiscoveryAction(null, button)) return;
                dialog.hide();
                dialogs.delete(frm);
                const state = createState(frm);
                if (state) initializations.delete(frm);
                if (initialization.pendingDirty && state) markDirty(frm, "DCO");
                return;
            }
            const card = button.closest("[data-draft-id]");
            const record = card && accepted.get(card.dataset.draftId);
            if (!record || !beginDiscoveryAction(card, button)) return;
            if (action === "continue") {
                Promise.resolve().then(async () => {
                    const current = await repository().read(recoveryIdentity(record.draft_id));
                    if (!ownsDiscovery()) return false;
                    if (!current || current.ok !== true) {
                        throw new Error(translate("Could not verify the local draft."));
                    }
                    const currentRecord = current.value;
                    if (
                        !currentRecord
                        || Number(currentRecord.recovery_revision) !== Number(record.recovery_revision)
                        || (currentRecord.official_save_attempted_at || null)
                            !== (record.official_save_attempted_at || null)
                    ) {
                        accepted.delete(record.draft_id);
                        releaseDiscoveryAction(card, button);
                        freezeCardActions(card, button);
                        showRecoveryError(translate("The draft changed in another tab. Reopen the order before continuing it."));
                        return false;
                    }
                    await continueDraft(frm, currentRecord);
                    if (initializations.get(frm) === initialization) initializations.delete(frm);
                    return true;
                })
                    .catch((error) => {
                        if (!ownsDiscovery()) return;
                        releaseDiscoveryAction(card, button);
                        showRecoveryError(error && error.message);
                    });
                return;
            }
            if (action === "delete") {
                const remove = async () => {
                    const repo = repository();
                    const identity = recoveryIdentity(record.draft_id);
                    const result = await repo.delete(
                        identity,
                        record.recovery_revision,
                        record.official_save_attempted_at
                    );
                    if (!ownsDiscovery()) return;
                    if (!result || result.ok !== true) {
                        const code = String(result && result.error && result.error.code || "");
                        const ownershipConflict = ["stale_revision", "save_attempt_conflict"].includes(code);
                        if (ownershipConflict) {
                            await repo.read(identity);
                            if (!ownsDiscovery()) return;
                            accepted.delete(record.draft_id);
                            releaseDiscoveryAction(card, button);
                            freezeCardActions(card, button);
                        } else {
                            releaseDiscoveryAction(card, button);
                        }
                        showRecoveryError(
                            ownershipConflict
                                ? translate("The draft changed in another tab. Reopen the order before deleting it.")
                                : translate("Could not delete the local draft.")
                        );
                        return;
                    }
                    accepted.delete(record.draft_id);
                    displayedDraftIds.delete(record.draft_id);
                    card.remove();
                    if (!displayedDraftIds.size) {
                        dialog.hide();
                        dialogs.delete(frm);
                        initializations.delete(frm);
                        const state = createState(frm);
                        if (initialization.pendingDirty && state) markDirty(frm, "DCO");
                    } else {
                        releaseDiscoveryAction(card, button);
                    }
                };
                if (meaningful(recovery.summarize(record)) && typeof frappe.confirm === "function") {
                    frappe.confirm(
                        translate("Do you want to permanently delete this local draft?"),
                        remove,
                        () => {
                            if (ownsDiscovery()) releaseDiscoveryAction(card, button);
                        }
                    );
                } else {
                    remove();
                }
            }
        });
        return dialog;
    }

    function initializeNewForm(frm) {
        if (!isNew(frm) || currentState(frm)) return Promise.resolve(currentState(frm));
        const active = initializations.get(frm);
        if (active) return active.promise;
        const context = documentContext();
        const documentToken = context && typeof context.capture === "function"
            ? context.capture(frm)
            : null;
        const initialization = { pendingDirty: false, promise: null, documentToken };
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, DISCOVERY_CLEANUP_EFFECT, () => {
                if (initializations.get(frm) === initialization) initializations.delete(frm);
                const dialog = dialogs.get(frm);
                if (dialog && typeof dialog.hide === "function") dialog.hide();
                dialogs.delete(frm);
            });
        }
        initialization.promise = Promise.resolve()
            .then(() => root.NewRecovery.discover(repository(), recoveryIdentity("discovery")))
            .then((result) => {
                const stillCurrent = !context
                    || (typeof context.isCurrent === "function"
                        ? context.isCurrent(frm, documentToken)
                        : (typeof context.isSameDocument !== "function"
                            || context.isSameDocument(frm, documentToken)));
                if (!stillCurrent || !isNew(frm) || currentState(frm)) return currentState(frm);
                if (!result || result.ok !== true) {
                    if (initializations.get(frm) === initialization) initializations.delete(frm);
                    const state = createState(frm);
                    if (initialization.pendingDirty && state) markDirty(frm, "DCO");
                    return state;
                }
                return showDiscoveryDialog(
                    frm,
                    [...result.value.records],
                    [...result.value.rejected],
                    initialization
                );
            })
            .catch((error) => {
                console.debug("DCO NEW recovery discovery failed safely", error);
                if (initializations.get(frm) === initialization) initializations.delete(frm);
                const stillCurrent = !context
                    || (typeof context.isCurrent === "function"
                        ? context.isCurrent(frm, documentToken)
                        : (typeof context.isSameDocument !== "function"
                            || context.isSameDocument(frm, documentToken)));
                if (!stillCurrent || !isNew(frm)) return null;
                const state = createState(frm);
                if (initialization.pendingDirty && state) markDirty(frm, "DCO");
                return state;
            });
        initializations.set(frm, initialization);
        return initialization.promise;
    }

    function editRecoveryPermission(frm) {
        const permissions = window.AlmdinaPermissions;
        const revision = window.AlmdinaOrderRevisionUX;
        return Boolean(
            frm
            && frm.doctype === "Door Cutting Order"
            && !isNew(frm)
            && Number(frm.doc && frm.doc.docstatus || 0) === 0
            && String(frm.doc && frm.doc.status || "Draft") === "Draft"
            && !String(frm.doc && frm.doc.current_production_stage || "").trim()
            && permissions
            && typeof permissions.canDocument === "function"
            && permissions.canDocument(frm, "edit_order") === true
            && revision
            && typeof revision.canOfferEditSession === "function"
            && revision.canOfferEditSession(frm) === true
        );
    }

    function permittedDraftInput(dco, context, docName) {
        function allowed(field, doctype) {
            const df = frappe.meta?.get_docfield?.(doctype, field, docName);
            const group = doctype === "Door Cutting Order" ? "header" : "piece";
            return df && !Number(df.mask) && context.edit_recovery_read_fields?.[group]?.includes(field);
        }
        const headers = Object.fromEntries(root.Projection.HEADER_FIELDS
            .filter(field => Object.hasOwn(dco, field) && allowed(field, "Door Cutting Order"))
            .map(field => [field, dco[field]]));
        const pieces = dco.pieces.map(row => Object.fromEntries(Object.entries(row).filter(([field]) =>
            field === "piece_key" || (field !== "special_shape_drawing_json" && allowed(field, "Door Cutting Order Detail")))));
        return { projection_version: dco.projection_version, ...headers, pieces };
    }

    function cleanLoadedDocument(frm) {
        if (!frm || !frm.doc || frm.doc.__unsaved) return false;
        return typeof frm.is_dirty === "function" && frm.is_dirty() === false;
    }

    function editDiscoveryHtml(frm, summaries, official) {
        const cards = summaries.map((summary) => `
            <article class="dco-recovery-card" data-draft-id="${escapeHtml(summary.draft_id)}">
                <div class="dco-recovery-card__title">${escapeHtml(translate("Local edit draft"))}</div>
                <div><strong>${escapeHtml(translate("Last local save"))}:</strong> <bdi>${escapeHtml(userTimestamp(summary.captured_at))}</bdi></div>
                <div><strong>${escapeHtml(translate("Customer"))}:</strong> ${escapeHtml(summary.customer || translate("Not specified"))}</div>
                <div><strong>${escapeHtml(translate("Draft piece count"))}:</strong> ${summary.piece_count}</div>
                ${summary.versionConflict
                    ? `<div class="text-warning">${escapeHtml(translate("The server order changed after this draft was saved. It will not be applied automatically."))}</div>`
                    : ""}
                <div class="dco-recovery-card__actions almdina-ui">
                    ${uiButton({
                        label: translate(summary.versionConflict ? "Review draft differences" : "Restore edits"),
                        variant: "primary",
                        size: "btn-sm",
                        attrs: {
                            "data-edit-recovery-action": "continue",
                            disabled: !cleanLoadedDocument(frm),
                        },
                    })}
                    ${uiButton({
                        label: translate("Delete draft"),
                        variant: "danger",
                        size: "btn-sm",
                        attrs: { "data-edit-recovery-action": "delete" },
                    })}
                </div>
            </article>
        `).join("");
        return `
            <div class="almdina-ui" dir="${uiDirection()}">
            <div class="dco-recovery-intro">
                <div>${escapeHtml(translate("Order number"))}: <bdi dir="${"ltr"}">${escapeHtml(official.name)}</bdi></div>
                <div>${escapeHtml(translate("Official piece count"))}: ${official.pieces?.length || 0}</div>
                ${escapeHtml(translate("This local draft is not saved officially. Its allowed inputs will be restored after the server version is verified, and you must press Save to persist them officially."))}
            </div>
            </div>
            <div class="dco-recovery-list">${cards}</div>
        `;
    }

    function routeStillShowsOrder(frm) {
        if (!frm || !frm.doc || !frm.doc.name || typeof frappe.get_route !== "function") return false;
        const route = frappe.get_route() || [];
        return route[0] === "Form"
            && route[1] === "Door Cutting Order"
            && route.slice(2).join("/") === String(frm.doc.name);
    }

    function dismissEditRecoveryDialog(frm, initialization = null) {
        if (initialization && editInitializations.get(frm) !== initialization) return false;
        const dialog = dialogs.get(frm);
        if (dialog && dialogs.get(frm) === dialog) {
            dialog.__almdinaAllowHide = true;
            dialogs.delete(frm);
        }
        if (dialog && typeof dialog.hide === "function") dialog.hide();
        return true;
    }

    function hasPendingEditDecision(frm) {
        const active = editInitializations.get(frm);
        return Boolean(
            active
            && active.available
            && typeof active.isCurrent === "function"
            && active.isCurrent()
            && dialogs.has(frm)
        );
    }

    async function suspendForDeparture(frm) {
        const active = editInitializations.get(frm);
        if (active) active.available = false;
        dismissEditRecoveryDialog(frm, active || null);
        editInitializations.delete(frm);
        const state = states.get(frm);
        const costFlush = root.CostCheckpoint && typeof root.CostCheckpoint.suspend === "function"
            ? root.CostCheckpoint.suspend(frm)
            : Promise.resolve({ ok: true, value: null });
        if (!state || state.mode !== "EDIT") {
            await costFlush;
            return { ok: true, value: null };
        }
        if (state.departureFlush) {
            await costFlush;
            return state.departureFlush;
        }
        const flushing = Promise.all([flushState(frm, state), costFlush]).then((results) => {
            const result = results[0];
            if (!result || result.ok !== true) {
                frappe.show_alert?.({
                    message: translate("Could not save the local recovery copy. Keep this page open until the draft is resolved."),
                    indicator: "red",
                }, 8);
            }
            if (states.get(frm) === state) releaseEditState(frm, state);
            return result || { ok: false };
        });
        state.departureFlush = flushing;
        return flushing;
    }

    function displayConflictValue(value) {
        if (value === null || value === undefined || value === "") return "—";
        const text = typeof value === "object" ? JSON.stringify(value) : String(value);
        return text.length > 240 ? `${text.slice(0, 237)}…` : text;
    }

    function renderEditConflict(card, details) {
        if (!card || !details || !document || typeof document.createElement !== "function") return false;
        const oldPanel = card.querySelector("[data-edit-recovery-conflict]");
        if (oldPanel) oldPanel.remove();
        const panel = document.createElement("section");
        panel.setAttribute("data-edit-recovery-conflict", "true");
        const differences = details.differences || [];
        const rows = differences.slice(0, 40).map((difference) => {
            const fieldLabel = (doctype, field) => translate(frappe.meta?.get_docfield?.(
                doctype, field, details.source.target_name
            )?.label || field);
            const rawIdentity = difference.identity === "persisted_row_order"
                ? translate("Persisted piece order")
                : difference.identity;
            const label = difference.section === "header"
                ? fieldLabel("Door Cutting Order", rawIdentity)
                : `${rawIdentity}${difference.fieldname ? ` / ${fieldLabel("Door Cutting Order Detail", difference.fieldname)}` : ""}`;
            const description = difference.kind === "local_addition"
                ? translate("Local addition")
                : (difference.kind === "server_row_omitted"
                    ? translate("Server row removed in the local draft")
                    : (difference.kind === "order"
                        ? translate("Server order: {0}; local draft: {1}", [displayConflictValue(difference.server_value), displayConflictValue(difference.draft_value)])
                        : `${displayConflictValue(difference.server_value)} ← ${displayConflictValue(difference.draft_value)}`));
            return `<li><strong>${escapeHtml(label)}</strong>: ${escapeHtml(description)}</li>`;
        }).join("");
        const more = differences.length > 40
            ? `<li>${escapeHtml(translate("{0} more differences", [differences.length - 40]))}</li>`
            : "";
        panel.innerHTML = `
            <div class="text-warning"><strong>${escapeHtml(translate("Server version conflict"))}</strong></div>
            <div>${escapeHtml(translate("Source"))}: ${escapeHtml(details.source.target_doctype)} / ${escapeHtml(details.source.target_name)}</div>
            <div>${escapeHtml(translate("Draft saved at"))}: ${escapeHtml(details.source.captured_at || translate("Not specified"))}</div>
            <div>${escapeHtml(translate("Expected server version"))}: ${escapeHtml(details.versions.draft_expected)}</div>
            <div>${escapeHtml(translate("Loaded form version"))}: ${escapeHtml(details.versions.loaded_form)}</div>
            <div>${escapeHtml(translate("Current server version"))}: ${escapeHtml(details.versions.current_server)}</div>
            <div>${escapeHtml(translate("Reviewable allowed-input differences"))}:</div>
            <ul>${rows || `<li>${escapeHtml(translate("No differences were found in the allowed DCO input fields."))}</li>`}${more}</ul>
            <div>${escapeHtml(translate("The draft was not applied. Copy its data or delete it after review."))}</div>
            <div class="almdina-ui">${uiButton({
                label: translate("Copy draft data"),
                variant: "secondary",
                size: "btn-sm",
                attrs: { "data-edit-recovery-action": "copy" },
            })}</div>
        `;
        card.appendChild(panel);
        const continueButton = card.querySelector('[data-edit-recovery-action="continue"]');
        if (continueButton) continueButton.disabled = true;
        return true;
    }

    async function copyEditDraft(card, contents, isCurrent) {
        try {
            if (!window.navigator?.clipboard?.writeText) throw new Error("Clipboard is not available");
            await window.navigator.clipboard.writeText(contents);
            if (isCurrent()) frappe.show_alert?.({
                message: translate("Local draft data was copied."),
                indicator: "green",
            });
        } catch (error) {
            if (!isCurrent()) return;
            const panel = card.querySelector("[data-edit-recovery-conflict]");
            if (!panel) throw error;
            const label = translate("Copy the local draft data manually");
            let textarea = panel.querySelector(".dco-recovery-copy");
            if (!textarea) {
                textarea = document.createElement("textarea");
                textarea.className = "form-control dco-recovery-copy";
                textarea.rows = 8;
                textarea.readOnly = true;
                textarea.setAttribute("aria-label", label);
                textarea.setAttribute("dir", "ltr");
                panel.appendChild(textarea);
            }
            textarea.value = contents;
            textarea.select();
            frappe.show_alert?.({ message: label, indicator: "orange" });
        }
    }

    function writableRecoveryField(frm, row, fieldname, writeFields, grid = null) {
        const control = grid
            ? grid.grid_rows_by_docname?.[row.name]?.get_field?.(fieldname)
            : (frm.get_field?.(fieldname) || frm.fields_dict?.[fieldname]);
        const df = control?.df || frappe.meta?.get_docfield?.(
            grid ? "Door Cutting Order Detail" : "Door Cutting Order", fieldname, frm.doc.name
        );
        const levels = grid?.perm || frm.perm;
        if (!df || !levels || df.get_status || Number(frm.read_only) || Number(df.mask)
            || !writeFields?.[grid ? "piece" : "header"]?.includes(fieldname)
            || frm.state_fieldname === fieldname
            || frm.states?.update_fields?.includes(fieldname)) return false;
        // Custom DCO editors own the hidden measurement inputs in the allowlist.
        // Remove only static visibility on a copy; native restrictions still apply.
        const field = grid ? { ...df, hidden: 0 } : { ...df };
        return frappe.perm?.get_field_display_status?.(field, row, levels) === "Write";
    }

    function captureEditRestoreSnapshot(frm) {
        const doc = frm.doc;
        const pieces = Array.isArray(doc.pieces) ? doc.pieces : [];
        const localStore = window.locals || (frappe.model && frappe.model.locals) || null;
        const localRegistrations = localStore ? pieces.map((row) => {
            const doctype = String(row.doctype || "");
            const name = String(row.name || "");
            const table = doctype && localStore[doctype];
            return {
                doctype,
                name,
                row,
                table,
                exists: Boolean(table && Object.prototype.hasOwnProperty.call(table, name)),
                value: table && table[name],
            };
        }) : [];
        return {
            doc,
            piecesRef: doc.pieces,
            pieces: [...pieces],
            rows: pieces.map((row) => ({ row, values: Object.entries(row) })),
            headers: root.Projection.HEADER_FIELDS.map((fieldname) => ({
                fieldname,
                exists: Object.prototype.hasOwnProperty.call(doc, fieldname),
                value: doc[fieldname],
            })),
            unsavedExists: Object.prototype.hasOwnProperty.call(doc, "__unsaved"),
            unsaved: doc.__unsaved,
            frmDirtyExists: Object.prototype.hasOwnProperty.call(frm, "dirtyState"),
            frmDirty: frm.dirtyState,
            localStore,
            localRegistrations,
        };
    }

    function restoreEditRestoreSnapshot(frm, snapshot, addedRows = [], canRefresh = () => true) {
        if (!snapshot || frm.doc !== snapshot.doc) return false;
        snapshot.rows.forEach(({ row, values }) => {
            Object.keys(row).forEach((key) => { delete row[key]; });
            values.forEach(([key, value]) => { row[key] = value; });
        });
        if (Array.isArray(snapshot.piecesRef)) {
            snapshot.piecesRef.splice(0, snapshot.piecesRef.length, ...snapshot.pieces);
        }
        frm.doc.pieces = snapshot.piecesRef;
        snapshot.headers.forEach(({ fieldname, exists, value }) => {
            if (exists) frm.doc[fieldname] = value;
            else delete frm.doc[fieldname];
        });
        if (snapshot.unsavedExists) frm.doc.__unsaved = snapshot.unsaved;
        else delete frm.doc.__unsaved;
        if (snapshot.frmDirtyExists) frm.dirtyState = snapshot.frmDirty;
        else delete frm.dirtyState;
        if (snapshot.localStore) {
            snapshot.localRegistrations.forEach((saved) => {
                if (!saved.doctype || !saved.name) return;
                let table = snapshot.localStore[saved.doctype];
                if (!table && saved.table) {
                    table = saved.table;
                    snapshot.localStore[saved.doctype] = table;
                }
                if (!table) return;
                if (saved.exists) table[saved.name] = saved.value;
                else if (table[saved.name] === saved.row) delete table[saved.name];
            });
            addedRows.forEach((row) => {
                const doctype = String(row && row.doctype || "");
                const name = String(row && row.name || "");
                const table = doctype && snapshot.localStore[doctype];
                if (table && name && table[name] === row) delete table[name];
            });
        }
        try {
            if (canRefresh() && typeof frm.refresh_fields === "function") {
                frm.refresh_fields(root.Projection.HEADER_FIELDS);
            }
            if (canRefresh() && typeof frm.refresh_field === "function") frm.refresh_field("pieces");
            const grid = frm.fields_dict && frm.fields_dict.pieces && frm.fields_dict.pieces.grid;
            if (canRefresh() && grid && typeof grid.refresh === "function") grid.refresh();
        } catch (error) {
            console.debug("DCO form controls could not refresh after recovery rollback", error);
        }
        return true;
    }

    async function applyEditProjection(frm, selected, patch, guards) {
        const forbidden = () => new root.EditRecovery.EditRecoveryError(
            "permission_denied", "Current edit authority could not be verified"
        );
        const current = () => guards.isCurrent() && guards.isSessionCurrent() && editRecoveryPermission(frm);
        const checkCurrent = () => {
            if (!current()) throw forbidden();
        };
        let writeFields = guards.writeFields;
        const checkServer = async () => {
            checkCurrent();
            const eligibility = await root.EditRecoveryApi.readEditContext(frm.doc.name);
            checkCurrent();
            if (eligibility.edit_recovery_pre_dispatch !== true) {
                throw new root.EditRecovery.EditRecoveryError("production_locked", "The order left pre-dispatch Draft");
            }
            if (eligibility.edit_recovery_eligible !== true || eligibility.modified !== selected.expected_server_modified) {
                throw forbidden();
            }
            writeFields = eligibility.edit_recovery_write_fields;
        };
        const grid = frm.fields_dict?.pieces?.grid;
        if (grid?.df?.options !== "Door Cutting Order Detail" || currentState(frm)) throw forbidden();

        const app = root.EditRecovery;
        const originalRows = [...frm.doc.pieces];
        const rowsByName = new Map(originalRows.map(row => [row.name, row]));
        const retainedNames = new Set(patch.pieces.map(item => item.existing_name));
        const removedRows = originalRows.filter(row => !retainedNames.has(row.name));
        const addsRows = patch.pieces.some(item => !item.existing_name);
        const structuralChange = addsRows || removedRows.length
            || originalRows.some((row, index) => row.name !== patch.pieces[index]?.existing_name);
        const tableWritable = () => writeFields?.header?.includes("pieces") && frappe.perm?.get_field_display_status?.(
            { ...grid.df, hidden: 0 }, frm.doc, grid.perm || frm.perm
        ) === "Write";
        const checkFields = (hydrated = false) => {
            if (structuralChange && !tableWritable()) throw forbidden();
            for (const [field, value] of Object.entries(patch.headers)) {
                if (!app.valuesMatch(value, rollback.docValues[field]) && !writableRecoveryField(frm, frm.doc, field, writeFields)) {
                    throw forbidden();
                }
            }
            for (const [index, item] of patch.pieces.entries()) {
                const row = hydrated ? frm.doc.pieces[index] : rowsByName.get(item.existing_name);
                const baseline = rollback.rowValues.get(item.existing_name) || {};
                const prospective = row || { doctype: grid.df.options, parent: frm.doc.name, docstatus: 0, __islocal: 1 };
                for (const [field, value] of Object.entries(item.values)) {
                    if (!app.valuesMatch(value, baseline[field]) && !writableRecoveryField(frm, prospective, field, writeFields, grid)) {
                        throw forbidden();
                    }
                }
            }
        };
        if ((structuralChange && !tableWritable())
            || (addsRows && (grid.cannot_add_rows || grid.df.cannot_add_rows || !frm.add_child))
            || (removedRows.length && (grid.cannot_delete_rows || grid.df.cannot_delete_rows || !frappe.model?.clear_doc))
            || ((addsRows || removedRows.length) && !frm.script_manager?.trigger)) throw forbidden();

        const rollback = captureEditRestoreSnapshot(frm);
        rollback.docValues = Object.fromEntries(rollback.headers.map(({ fieldname, value }) => [fieldname, value]));
        rollback.rowValues = new Map(rollback.rows.map(({ row, values }) => [row.name, Object.fromEntries(values)]));
        const state = createState(frm, { record: selected });
        if (!state?.session.beginRestore()) throw forbidden();
        const addedRows = [];
        const restoreOwnership = { doc: frm.doc, isCurrent: guards.rollbackCurrent };
        editRestoreInProgress.set(frm, restoreOwnership);
        try {
            checkFields();
            for (const row of removedRows) {
                await frm.script_manager.trigger("before_pieces_remove", row.doctype, row.name);
                checkCurrent();
            }
            await checkServer();
            // Check the exact displayed checkpoint once more before touching the model.
            await app.readSelected(repository(), { ...recoveryIdentity(selected.draft_id), target_name: frm.doc.name }, selected);
            checkCurrent();
            checkFields();

            for (const row of removedRows) frappe.model.clear_doc(row.doctype, row.name);
            const restoredRows = [];
            for (const item of patch.pieces) {
                let row = rowsByName.get(item.existing_name);
                if (!row) {
                    row = frm.add_child("pieces");
                    if (!row?.name || !frm.doc.pieces.includes(row)) throw forbidden();
                    row.__unedited = true;
                    addedRows.push(row);
                    state.pieceKeys.set(row, item.piece_key);
                    await frm.script_manager.trigger("pieces_add", row.doctype, row.name);
                    checkCurrent();
                } else {
                    const canonicalRow = guards.serverRows.get(row.name);
                    if (canonicalRow && Object.hasOwn(canonicalRow, "special_shape_drawing_json")) {
                        row.special_shape_drawing_json = canonicalRow.special_shape_drawing_json;
                    }
                }
                for (const [field, value] of Object.entries(item.values)) {
                    if (!app.valuesMatch(value, row[field])) row[field] = cloneHydrationValue(value);
                }
                restoredRows.push(row);
            }
            frm.doc.pieces.splice(0, frm.doc.pieces.length, ...restoredRows);
            restoredRows.forEach((row, index) => { row.idx = index + 1; });
            for (const [field, value] of Object.entries(patch.headers)) {
                if (!app.valuesMatch(value, frm.doc[field])) frm.doc[field] = cloneHydrationValue(value);
            }
            for (const row of removedRows) {
                await frm.script_manager.trigger("pieces_remove", row.doctype, row.name);
                checkCurrent();
            }
            frm.refresh_fields?.(Object.keys(patch.headers));
            frm.refresh_field?.("pieces");
            await rebuildDerivedUi(frm);
            checkCurrent();
            if (!app.inputsMatch(frm.doc, patch)) throw new Error("Recovered order inputs changed during hydration");
            await checkServer();
            await app.readSelected(repository(), { ...recoveryIdentity(selected.draft_id), target_name: frm.doc.name }, selected);
            checkCurrent();
            checkFields(true);
            state.session.completeRestore();
            frm.dirty();
            window.AlmdinaOrderMutationImpactPolicy?.recordRestoredInputs?.(frm, {
                structuralChange: Boolean(structuralChange),
                headerFields: Object.keys(patch.headers).filter(field =>
                    !app.valuesMatch(patch.headers[field], rollback.docValues[field], field)),
                pieceChanges: patch.pieces.map((item, index) => ({
                    row: restoredRows[index],
                    fieldnames: Object.keys(item.values).filter(field =>
                        !app.valuesMatch(item.values[field], rollback.rowValues.get(item.existing_name)?.[field], field)),
                })),
            });
            state.session.markDirty("DCO");
            scheduleFlush(frm, state);
            return true;
        } catch (error) {
            if (guards.rollbackCurrent()) {
                restoreEditRestoreSnapshot(frm, rollback, addedRows, guards.rollbackCurrent);
                if (states.get(frm) === state) {
                    states.delete(frm);
                    if (state.statusElement) state.statusElement.remove();
                    restoreSaveObserver(frm);
                    state.session.dispose();
                }
            }
            throw error;
        } finally {
            if (editRestoreInProgress.get(frm) === restoreOwnership) editRestoreInProgress.delete(frm);
        }
    }

    function showEditRecoveryDialog(frm, records, initialization, eligibility, official) {
        const app = root.EditRecovery;
        const identity = initialization.identity;
        const summaries = [];
        const accepted = new Map();
        records.forEach((record) => {
            try {
                const dco = permittedDraftInput(app.validateRecord(
                    record,
                    { ...identity, draft_id: record.draft_id },
                    record.expected_server_modified
                ), eligibility, identity.target_name);
                const summary = Object.freeze({
                    draft_id: String(record.draft_id),
                    captured_at: String(record.captured_at),
                    customer: String(dco.customer || "").trim(),
                    piece_count: dco.pieces.length,
                    versionConflict: String(record.expected_server_modified || "")
                        !== official.modified || official.modified !== frm.doc.modified,
                });
                summaries.push(summary);
                accepted.set(summary.draft_id, record);
            } catch (error) {
                console.debug("Ignoring invalid DCO edit recovery record", error && error.code);
            }
        });
        if (!summaries.length) {
            editInitializations.delete(frm);
            return null;
        }
        const dialog = new frappe.ui.Dialog({
            title: translate("Restore order edits"),
            static: true,
            fields: [{ fieldtype: "HTML", fieldname: "edit_recovery_drafts", options: editDiscoveryHtml(frm, summaries, official) }],
        });
        dialogs.set(frm, dialog);
        dialog.onhide = () => {
            if (dialog.__almdinaAllowHide) return;
            if (dialogs.get(frm) !== dialog || editInitializations.get(frm) !== initialization) return;
            if (initialization.isCurrent() && initialization.available && routeStillShowsOrder(frm)) {
                dialog.show();
                return;
            }
            dialogs.delete(frm);
        };
        dialog.show();
        const wrapper = dialog.$wrapper && typeof dialog.$wrapper.get === "function"
            ? dialog.$wrapper.get(0)
            : dialog.$wrapper;
        if (!wrapper || typeof wrapper.addEventListener !== "function") return dialog;
        const ownsDiscovery = () => Boolean(
            editInitializations.get(frm) === initialization
            && dialogs.get(frm) === dialog
            && initialization.isCurrent()
        );
        let actionInFlight = false;
        const buttons = () => typeof wrapper.querySelectorAll === "function"
            ? [...wrapper.querySelectorAll("[data-edit-recovery-action]")]
            : [];
        const reviewed = new Set();
        const lockButtons = (locked) => buttons().forEach((button) => {
            const card = button.closest("[data-draft-id]");
            button.disabled = locked || (button.dataset.editRecoveryAction === "continue"
                && (reviewed.has(card?.dataset.draftId) || !cleanLoadedDocument(frm)));
        });
        wrapper.addEventListener("click", async (event) => {
            const button = event.target.closest("[data-edit-recovery-action]");
            if (!button || button.disabled || actionInFlight || !ownsDiscovery()) return;
            const action = button.dataset.editRecoveryAction;
            const card = button.closest("[data-draft-id]");
            const selected = card && accepted.get(card.dataset.draftId);
            if (!selected) return;
            const scopedIdentity = { ...identity, draft_id: selected.draft_id };
            if (action === "copy") {
                actionInFlight = true;
                lockButtons(true);
                try {
                    const local = await app.readSelected(repository(), scopedIdentity, selected);
                    const fresh = await root.EditRecoveryApi.readEditContext(identity.target_name);
                    if (!ownsDiscovery() || !fresh.edit_recovery_eligible) return;
                    const contents = JSON.stringify(permittedDraftInput(
                        app.validateRecord(local, scopedIdentity, local.expected_server_modified),
                        fresh, identity.target_name
                    ), null, 2);
                    await copyEditDraft(card, contents, ownsDiscovery);
                } catch (error) {
                    if (ownsDiscovery()) showRecoveryError(translate("Could not copy the local draft data."));
                } finally {
                    actionInFlight = false;
                    if (ownsDiscovery()) lockButtons(false);
                }
                return;
            }
            actionInFlight = true;
            lockButtons(true);
            if (action === "continue") {
                let started = false;
                const guard = ownsDiscovery;
                const token = initialization.documentToken;
                const coordinator = window.AlmdinaDcoEditSessionCoordinator;
                let restoreGeneration = initialization.activeOrderSession
                    ? Number(initialization.sessionGeneration)
                    : null;
                const capability = () => editRecoveryPermission(frm);
                const isSessionCurrent = () => {
                    return restoreGeneration !== null
                        && coordinator
                        && typeof coordinator.isSessionCurrent === "function"
                        && coordinator.isSessionCurrent(frm, {
                            kind: "order",
                            document: token,
                            sessionGeneration: restoreGeneration,
                        });
                };
                let freshContext;
                let freshDoc;
                const isSessionGenerationCurrent = () => {
                    if (!coordinator || typeof coordinator.snapshot !== "function") return false;
                    const snapshot = coordinator.snapshot(frm);
                    return Number(snapshot.sessionGeneration) === Number(
                        restoreGeneration === null ? initialization.sessionGeneration : restoreGeneration,
                    )
                        && snapshot.phase === (restoreGeneration === null ? "idle" : "editing")
                        && snapshot.activeKind === (restoreGeneration === null ? null : "order");
                };
                const operation = root.EditRecovery.restore(selected, {
                    repository: repository(),
                    identity: scopedIdentity,
                    modified: String(frm.doc.modified || ""),
                    currentModified: () => String(frm.doc.modified || ""),
                    doc: frm.doc,
                    isCurrent: guard,
                    isClean: () => cleanLoadedDocument(frm),
                    isSessionGenerationCurrent,
                    fetchServerDocument: async () => {
                        freshContext = await root.EditRecoveryApi.readEditContext(identity.target_name);
                        if (freshContext.edit_recovery_pre_dispatch !== true) {
                            throw new app.EditRecoveryError("production_locked", "The order left pre-dispatch Draft");
                        }
                        if (!guard() || !freshContext.edit_recovery_eligible) {
                            throw new app.EditRecoveryError("permission_denied", "Edit recovery denied");
                        }
                        freshDoc = await root.EditRecoveryApi.readOrder(identity.target_name);
                        if (freshDoc.modified !== freshContext.modified) throw new Error("Server order changed during verification");
                        return freshDoc;
                    },
                    projectConflict: dco => permittedDraftInput(dco, freshContext, identity.target_name),
                    canEdit: capability,
                    reuseSession: () => Boolean(
                        initialization.activeOrderSession
                        && isSessionGenerationCurrent()
                        && isSessionCurrent()
                    ),
                    canStart: () => Boolean(
                        coordinator
                        && typeof coordinator.canStart === "function"
                        && coordinator.canStart(frm, "order")
                    ),
                    startEdit: async () => {
                        if (initialization.activeOrderSession) return isSessionCurrent();
                        const result = await coordinator.start(frm, "order");
                        if (result !== true) return false;
                        const snapshot = coordinator.snapshot(frm);
                        if (!snapshot
                            || snapshot.phase !== "editing"
                            || snapshot.activeKind !== "order"
                            || Number(snapshot.sessionGeneration) !== Number(initialization.sessionGeneration) + 1) return false;
                        // Bind once, immediately after this restore successfully starts its session.
                        restoreGeneration = Number(snapshot.sessionGeneration);
                        started = true;
                        return isSessionCurrent();
                    },
                    isSessionCurrent,
                    apply: (patch, exactRecord) => {
                        if (!guard() || !isSessionCurrent() || !capability()) {
                            throw new Error("DCO edit permission or form ownership changed before restore");
                        }
                        const active = currentState(frm) || null;
                        if (active && active.session.snapshot().mode !== "EDIT") {
                            throw new Error("The active recovery session does not own this DCO edit");
                        }
                        return applyEditProjection(frm, exactRecord, patch, {
                            isCurrent: guard,
                            rollbackCurrent: initialization.isCurrent,
                            isSessionCurrent,
                            writeFields: freshContext.edit_recovery_write_fields,
                            serverRows: new Map((freshDoc.pieces || []).map(row => [row.name, row])),
                        });
                    },
                });
                Promise.resolve(operation)
                    .then((result) => {
                        if (!ownsDiscovery()) return;
                        dismissEditRecoveryDialog(frm, initialization);
                        frappe.show_alert({
                            message: translate("The draft was restored to edit mode. Press Save to persist it officially."),
                            indicator: "blue",
                        }, 6);
                        return result;
                    })
                    .catch(async (error) => {
                        if (started && initialization.isCurrent() && isSessionCurrent()) {
                            try {
                                await coordinator.cancel(frm, "order", { rollbackStart: true });
                            } catch (cancelError) { /* recovery draft remains */ }
                        }
                        if (!ownsDiscovery()) return;
                        actionInFlight = false;
                        lockButtons(false);
                        if (error?.code === "version_conflict" && error.details) {
                            reviewed.add(selected.draft_id);
                            renderEditConflict(card, error.details);
                        }
                        const message = error && error.code === "dirty_document"
                            ? translate("Save or cancel the current form changes before restoring the draft.")
                            : (error && error.code === "version_conflict"
                                ? translate("The server order changed. The local draft was retained and was not applied.")
                                : translateEditRecoveryError(error));
                        showRecoveryError(message);
                    });
                return;
            }
            if (action === "delete") {
                const discard = async () => {
                    if (!ownsDiscovery()) return;
                    let result;
                    try {
                        result = await repository().delete(
                            { ...identity, draft_id: selected.draft_id },
                            selected.recovery_revision,
                            selected.official_save_attempted_at
                        );
                    } catch (error) {
                        if (!ownsDiscovery()) return;
                        actionInFlight = false;
                        lockButtons(false);
                        showRecoveryError(translate("Could not confirm local draft deletion. The draft was retained for later verification."));
                        return;
                    }
                    if (!ownsDiscovery()) return;
                    if (!result || result.ok !== true) {
                        actionInFlight = false;
                        lockButtons(false);
                        showRecoveryError(translate("The local draft changed or could not be deleted. It was retained for later verification."));
                        return;
                    }
                    accepted.delete(selected.draft_id);
                    card.remove();
                    if (!accepted.size) {
                        initialization.available = false;
                        frm.remove_custom_button?.(translate("Restore order edits"));
                        dismissEditRecoveryDialog(frm, initialization);
                        const revision = window.AlmdinaOrderRevisionUX;
                        if (revision && typeof revision.isEditSessionActive === "function"
                            && revision.isEditSessionActive(frm)
                            && typeof revision.ensureLockedPrimaryAction === "function") {
                            revision.ensureLockedPrimaryAction(frm);
                        }
                    }
                    else {
                        actionInFlight = false;
                        lockButtons(false);
                    }
                };
                if (typeof frappe.confirm === "function") {
                    frappe.confirm(translate("Delete this local edit draft permanently?"), discard, () => {
                        if (!ownsDiscovery()) return;
                        actionInFlight = false;
                        lockButtons(false);
                    });
                } else {
                    actionInFlight = false;
                    lockButtons(false);
                }
            }
        });
        return dialog;
    }

    function initializeEditForm(frm, reopen = false) {
        if (!frm?.doc || isNew(frm) || !root.EditRecovery || !root.EditRecoveryApi || editRestoreOwnsDocument(frm)) {
            return Promise.resolve(null);
        }
        if (frm.__almdina_reloading_official_visit) return Promise.resolve(null);
        if (!reopen && frm.__almdina_edit_session_abandoned && typeof frm.is_dirty === "function" && frm.is_dirty()
            && typeof frm.reload_doc === "function") {
            frm.__almdina_reloading_official_visit = true;
            return Promise.resolve(frm.reload_doc()).finally(() => {
                frm.__almdina_reloading_official_visit = false;
            }).then(() => {
                if (window.cur_frm && window.cur_frm !== frm) return null;
                return initializeEditForm(frm);
            });
        }
        const active = editInitializations.get(frm);
        if (active?.isCurrent() && dialogs.has(frm)) {
            if (reopen) dialogs.get(frm)?.show?.();
            offerEditRecoveryButton(frm, active);
            return active.promise;
        }
        if (active?.isCurrent() && !reopen && active.loadedModified === frm.doc.modified) {
            offerEditRecoveryButton(frm, active);
            return active.promise;
        }
        const context = documentContext();
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        const documentToken = context?.capture(frm);
        if (!documentToken || !coordinator) return Promise.resolve(null);
        const identity = { ...recoveryIdentity("discovery"), target_name: frm.doc.name };
        const visit = documentTokenGuard(frm, documentToken);
        const isCurrent = () => visit() && siteIdentity() === identity.site && userIdentity() === identity.user;
        if (!isCurrent() || !identity.target_name || !identity.site || !identity.user) return Promise.resolve(null);
        const initialization = {
            documentToken, isCurrent, identity, available: false, promise: null,
            loadedModified: frm.doc.modified,
        };
        context.registerCleanup(frm, `${DISCOVERY_CLEANUP_EFFECT}-edit`, () => {
            if (editInitializations.get(frm) !== initialization) return;
            dismissEditRecoveryDialog(frm, initialization, false);
            editInitializations.delete(frm);
        });
        editInitializations.set(frm, initialization);
        if (reopen) frm.remove_custom_button?.(translate("Restore order edits"));
        initialization.promise = (async () => {
            try {
                const result = await root.EditRecovery.discover(repository(), identity);
                if (!isCurrent() || editInitializations.get(frm) !== initialization) return null;
                if (!result?.ok) {
                    renderCheckpointStatus(frm, null, { state: "ERROR" });
                    return null;
                }
                const records = result.value.records.filter(record => record.dirty_scope === "DCO");
                if (!records.length) return null;
                const eligibility = await root.EditRecoveryApi.readEditContext(identity.target_name);
                if (!isCurrent() || editInitializations.get(frm) !== initialization) return null;
                if (!eligibility.edit_recovery_pre_dispatch) {
                    frappe.show_alert?.({
                        message: translate("A local edit draft is retained, but it cannot be restored after production starts. Use Return to draft with the required permission."),
                        indicator: "orange",
                    }, 8);
                }
                if (!eligibility.edit_recovery_eligible) return null;
                const official = await root.EditRecoveryApi.readOrder(identity.target_name);
                if (!isCurrent() || editInitializations.get(frm) !== initialization
                    || eligibility.modified !== official.modified) return null;
                initialization.available = true;
                offerEditRecoveryButton(frm, initialization);
                const snapshot = coordinator.snapshot(frm);
                const mayOpen = !currentState(frm) && cleanLoadedDocument(frm)
                    && (snapshot.phase === "idle" || (snapshot.phase === "editing" && snapshot.activeKind === "order"));
                if (!mayOpen) {
                    if (reopen) showRecoveryError(translate("Save or cancel the current form changes before restoring the draft."));
                    return null;
                }
                initialization.sessionGeneration = snapshot.sessionGeneration;
                initialization.activeOrderSession = snapshot.activeKind === "order";
                return showEditRecoveryDialog(frm, records, initialization, eligibility, official);
            } catch (error) {
                console.debug("DCO EDIT recovery discovery failed safely", error);
                return null;
            }
        })();
        return initialization.promise;
    }

    function offerEditRecoveryButton(frm, initialization) {
        if (!initialization.available || !initialization.isCurrent() || !frm.add_custom_button
            || !editRecoveryPermission(frm)) return;
        const label = translate("Restore order edits");
        frm.remove_custom_button?.(label);
        frm.add_custom_button(label, () => initializeEditForm(frm, true));
    }


    function flushState(frm, state = currentState(frm)) {
        if (editRestoreOwnsDocument(frm)) return Promise.resolve({ ok: true, value: null });
        if (!state) return Promise.resolve({ ok: true, value: null });
        return state.session.flush()
            .catch((error) => ({
                ok: false,
                error: { code: String(error && error.code || "storage_failure"), message: String(error && error.message || error) },
            }))
            .then((result) => {
                const code = String(result && result.error && result.error.code || "");
                if (["stale_revision", "revision_conflict", "save_attempt_conflict"].includes(code)) {
                    quarantineExternalRevision(state, code);
                }
                return result;
            });
    }

    function scheduleFlush(frm, state) {
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, CHECKPOINT_EFFECT, () => { flushState(frm, state); });
            return;
        }
        Promise.resolve().then(() => flushState(frm, state));
    }

    function markDirty(frm, dirtyScope = "DCO") {
        if (editRestoreOwnsDocument(frm)) return false;
        if (!isEligible(frm, dirtyScope)) return false;
        let state = currentState(frm);
        if (!state && isNew(frm)) {
            const initialization = initializations.get(frm);
            if (initialization) initialization.pendingDirty = true;
            else initializeNewForm(frm);
            return false;
        }
        state = state || ensureState(frm, dirtyScope);
        if (!state) return false;
        if (state.externalRevisionConflict) return false;
        try {
            if (state.session.snapshot().state === root.CheckpointSession.STATES.RESTORING) return false;
            state.session.markDirty(dirtyScope);
            scheduleFlush(frm, state);
            return true;
        } catch (error) {
            renderCheckpointStatus(frm, null, { state: "ERROR" });
            console.debug("DCO local recovery mutation was not checkpointed", error);
            return false;
        }
    }

    function workspaceChanged(event, dirtyScope) {
        const frm = window.cur_frm;
        if (!frm || !isEligible(frm, dirtyScope)) return;
        const detail = event && event.detail || {};
        const context = documentContext();
        if (
            context
            && typeof context.formIdentity === "function"
            && detail.identity
            && detail.identity !== context.formIdentity(frm)
        ) return;
        const snapshot = detail.snapshot;
        if (!snapshot || snapshot.editing !== true || snapshot.dirty !== true) return;
        if (dirtyScope === "COST" && root.CostCheckpoint && typeof root.CostCheckpoint.noteStore === "function") {
            root.CostCheckpoint.noteStore(frm, snapshot);
            return;
        }
        markDirty(frm, dirtyScope);
    }

    function ensureWorkspaceSubscriptions(frm) {
        if (!frm || workspaceSubscriptions.has(frm)) return Boolean(frm);
        const unsubscribers = [
            ["PLAN", window.AlmdinaPlanWorkspaceState],
            ["COST", window.AlmdinaCostWorkspaceState],
        ].flatMap(([dirtyScope, owner]) => {
            const store = owner && typeof owner.storeFor === "function" ? owner.storeFor(frm) : null;
            if (!store || typeof store.subscribe !== "function") return [];
            return [store.subscribe((snapshot) => {
                if (!snapshot || snapshot.editing !== true || snapshot.dirty !== true) return;
                if (dirtyScope === "COST" && root.CostCheckpoint && typeof root.CostCheckpoint.noteStore === "function") {
                    root.CostCheckpoint.noteStore(frm, snapshot);
                    return;
                }
                markDirty(frm, dirtyScope);
            })];
        });
        if (!unsubscribers.length) return false;
        workspaceSubscriptions.set(frm, unsubscribers);
        const context = documentContext();
        if (context && typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, WORKSPACE_SUBSCRIPTIONS_EFFECT, () => {
                const current = workspaceSubscriptions.get(frm) || [];
                current.forEach((unsubscribe) => {
                    if (typeof unsubscribe === "function") unsubscribe();
                });
                workspaceSubscriptions.delete(frm);
            });
        }
        return true;
    }

    function captureDirtyWorkspace(frm) {
        const candidates = [
            ["PLAN", window.AlmdinaPlanWorkspaceState],
            ["COST", window.AlmdinaCostWorkspaceState],
        ].filter(([, owner]) => {
            const snapshot = owner && typeof owner.snapshot === "function" ? owner.snapshot(frm) : null;
            return Boolean(snapshot && snapshot.editing === true && snapshot.dirty === true);
        });
        if (candidates.length !== 1) return false;
        if (candidates[0][0] === "COST" && root.CostCheckpoint && typeof root.CostCheckpoint.noteStore === "function") {
            const snapshot = candidates[0][1] && candidates[0][1].snapshot
                ? candidates[0][1].snapshot(frm)
                : null;
            return root.CostCheckpoint.noteStore(frm, snapshot);
        }
        return markDirty(frm, candidates[0][0]);
    }

    function provesNoInsert(error) {
        const xhr = error && (error.xhr || error.request || error);
        const response = xhr && xhr.responseJSON || error && error.responseJSON;
        const exceptionType = String(response && response.exc_type || "");
        return Boolean(
            Number(xhr && xhr.status || 0) > 0
            && response
            && (response.exc_type || response.exception || response.exc)
            && !["DuplicateEntryError", "UniqueValidationError"].includes(exceptionType)
        );
    }

    function permanentDocumentName(frm) {
        const name = String(frm && frm.doc && frm.doc.name || "").trim();
        if (!name || /^new-/i.test(name)) return "";
        return name;
    }

    function provesAcknowledgedOfficialInsert(frm, operation) {
        if (!frm || !frm.doc || !operation) return false;
        if (
            !operation.saveWasNew
            || operation.nativeInsertAllowed !== true
            || !operation.state
            || operation.state.mode !== "NEW"
        ) return false;
        // Frappe native Save promises resolve on transport failure too. Only a
        // synced permanent identity plus matching creation token is proof that
        // savedocs created the order; Promise settlement alone never is.
        if (isNew(frm)) return false;
        const permanentName = permanentDocumentName(frm);
        if (!permanentName) return false;
        const token = String(frm.doc.recovery_creation_token || "").trim();
        const draftId = String(
            operation.state.session
            && operation.state.session.snapshot().draft_id
            || ""
        ).trim();
        if (!token || !draftId || token !== draftId) return false;
        return true;
    }

    function allCurrentInputsSavedLocally(state) {
        if (!state || !state.session) return false;
        const snapshot = state.session.snapshot();
        if ([
            root.CheckpointSession.STATES.DIRTY,
            root.CheckpointSession.STATES.LOCAL_SAVING,
            root.CheckpointSession.STATES.ERROR,
            root.CheckpointSession.STATES.DISPOSED,
        ].includes(snapshot.state)) return false;
        const recoveryRevision = Number(snapshot.recovery_revision || 0);
        const savedRevision = Number(snapshot.saved_revision || 0);
        return recoveryRevision > 0 && savedRevision === recoveryRevision;
    }

    function notifyUnconfirmedOfficialSave(state, operation = null) {
        if (operation && operation.recoveryFeedbackShown === true) return false;
        if (operation) operation.recoveryFeedbackShown = true;
        const locallyProtected = allCurrentInputsSavedLocally(state);
        const message = locallyProtected
            ? translate("Order data was saved locally. Please check your internet connection and try again.")
            : translate("The order was not saved, and not all current changes could be confirmed locally. Please keep this page open and try again.");
        if (typeof frappe.show_alert === "function") {
            frappe.show_alert({
                message,
                indicator: locallyProtected ? "orange" : "red",
            });
        }
        return true;
    }

    async function retainUnconfirmedOfficialSave(operation) {
        const state = operation && operation.state;
        const attemptedAt = String(operation && operation.attemptedAt || "").trim();
        if (!state || !operation.saveWasNew || state.mode !== "NEW") return false;
        if (!attemptedAt) return false;
        const snapshot = state.session.snapshot();
        if (
            snapshot.official_save_attempted_at === attemptedAt
            && snapshot.state !== root.CheckpointSession.STATES.DISPOSED
        ) {
            state.session.markPendingReconciliation();
            return true;
        }
        return false;
    }

    async function handleOfficialSaveFailure(operation, error) {
        const state = operation && operation.state;
        const attemptedAt = String(operation && operation.attemptedAt || "").trim();
        if (!state || !operation.saveWasNew || state.mode !== "NEW") return;
        if (error && error.code === INACTIVE_SAVE_ERROR) {
            return;
        }
        if (provesNoInsert(error)) {
            if (!attemptedAt) return;
            const resumed = await clearProvenSaveAttempt(state, attemptedAt);
            const snapshot = state.session.snapshot();
            if (
                !resumed
                && snapshot.official_save_attempted_at === attemptedAt
                && snapshot.state !== root.CheckpointSession.STATES.DISPOSED
            ) state.session.markPendingReconciliation();
            return;
        }
        await retainUnconfirmedOfficialSave(operation);
        notifyUnconfirmedOfficialSave(state, operation);
    }

    function markObservedSaveAcknowledged(frm, state) {
        const operations = observedSaveOperations.get(frm);
        if (!operations || !state) return false;
        let marked = false;
        const permanentName = permanentDocumentName(frm);
        const token = String(frm && frm.doc && frm.doc.recovery_creation_token || "").trim();
        const draftId = String(state.session.snapshot().draft_id || "").trim();
        if (
            isNew(frm)
            || !permanentName
            || !token
            || !draftId
            || token !== draftId
        ) return false;
        for (const operation of operations) {
            if (operation.state !== state || operation.saveWasNew !== true) continue;
            operation.acknowledgedInsert = true;
            operation.acknowledgedName = permanentName;
            marked = true;
        }
        return marked;
    }

    async function handleOfficialSaveSuccess(frm, operation) {
        const state = operation && operation.state;
        if (!state || !operation.saveWasNew || state.mode !== "NEW") return;
        const acknowledged = operation.acknowledgedInsert === true
            || provesAcknowledgedOfficialInsert(frm, operation);
        if (!acknowledged) {
            await retainUnconfirmedOfficialSave(operation);
            notifyUnconfirmedOfficialSave(state, operation);
            return;
        }
        const attemptRevision = Number.isInteger(Number(operation.attemptedRevision))
            ? Number(operation.attemptedRevision)
            : state.session.snapshot().official_save_attempt_revision;
        await cleanupConfirmedNewDraft(
            frm,
            state,
            operation.acknowledgedName || permanentDocumentName(frm) || null,
            {
                expectedRevision: attemptRevision,
                expectedAttemptedAt: operation.cleanupAttemptedAt,
            }
        );
    }

    function bindObservedSaveOperation(frm, state) {
        const operations = observedSaveOperations.get(frm);
        if (!operations) return null;
        const operation = [...operations].find((candidate) => (
            candidate.state === state && candidate.beforeSaveBound !== true
        ));
        if (!operation) return null;
        operation.beforeSaveBound = true;
        return operation;
    }

    function installSaveObserver(frm) {
        if (!frm || typeof frm.save !== "function" || observedSaves.has(frm)) return false;
        const original = frm.save;
        const operations = observedSaveOperations.get(frm) || new Set();
        observedSaveOperations.set(frm, operations);
        const entry = { original, observed: null, operations };
        const observed = function observedRecoverySave(...args) {
            const state = currentState(frm);
            const snapshot = state && state.session.snapshot();
            const operation = {
                frm,
                state,
                saveWasNew: Boolean(
                    state
                    && state.saveWasNew
                    && state.mode === "NEW"
                    && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                ),
                attemptedAt: snapshot && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                    ? snapshot.official_save_attempted_at
                    : null,
                cleanupAttemptedAt: snapshot && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                    ? snapshot.official_save_attempted_at
                    : null,
                attemptedRevision: snapshot && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                    ? (
                        snapshot.official_save_attempt_revision != null
                            ? Number(snapshot.official_save_attempt_revision)
                            : snapshot.recovery_revision
                    )
                    : null,
                beforeSaveBound: Boolean(
                    snapshot && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                ),
                nativeInsertAllowed: Boolean(
                    snapshot && snapshot.state === root.CheckpointSession.STATES.OFFICIAL_SAVING
                ),
            };
            entry.operations.add(operation);
            const release = () => {
                entry.operations.delete(operation);
                if (
                    entry.operations.size === 0
                    && observedSaveOperations.get(frm) === entry.operations
                    && !observedSaves.has(frm)
                ) observedSaveOperations.delete(frm);
            };
            let result;
            try {
                if (state?.mode === "EDIT" && (!args[0] || args[0] === "Save")) {
                    const callback = args[1];
                    args[1] = function onObservedEditSave(response) {
                        const attempt = operation.editAttempt;
                        if (attempt && response?.exc) operation.editServerError = true;
                        if (attempt && !response?.exc) {
                            operation.editAcknowledgment = response?.docs?.find?.(doc =>
                                doc.doctype === "Door Cutting Order" && doc.name === attempt.name
                                && doc.modified && doc.modified !== attempt.modified && !doc.__islocal);
                        }
                        return callback?.apply(this, arguments);
                    };
                }
                result = original.apply(this, args);
            } catch (error) {
                return Promise.resolve(handleOfficialSaveFailure(operation, error))
                    .then(() => { throw error; })
                    .finally(release);
            }
            return Promise.resolve(result).then(
                async (value) => {
                    if (operation.editAttempt) await finishEditSave(frm, operation);
                    else await handleOfficialSaveSuccess(frm, operation);
                    return value;
                },
                async (error) => {
                    if (operation.editAttempt) reportUnconfirmedEditSave(operation);
                    await handleOfficialSaveFailure(operation, error);
                    throw error;
                }
            ).finally(release);
        };
        entry.observed = observed;
        observedSaves.set(frm, entry);
        frm.save = observed;
        return true;
    }

    async function prepareEditSave(frm, state, operation, isCurrent) {
        if (!operation || !root.EditRecovery || !isEditSessionActive(frm)) return;
        if (!isCurrent()) abortInactiveSave();
        const snapshot = state.session.snapshot();
        if (snapshot.dirty_scope && snapshot.dirty_scope !== "DCO") return;
        if (frm.doc.modified !== snapshot.expected_server_modified) {
            frappe.validated = false;
            showRecoveryError(translate("The server order changed. The local draft was retained and was not applied."));
            return;
        }
        state.session.markDirty("DCO");
        const flushed = await flushState(frm, state);
        if (!isCurrent()) abortInactiveSave();
        if (state.externalRevisionConflict) {
            frappe.validated = false;
            showRecoveryError(translate("A newer copy of this draft exists in another tab. Reopen the order before saving."));
            return;
        }
        const record = flushed?.ok && flushed.value;
        const current = state.session.snapshot();
        let patch = null;
        try {
            if (record?.recovery_revision === current.recovery_revision) {
                patch = root.EditRecovery.buildAllowlistedPatch(frm.doc, record.payload.dco);
                if (!root.EditRecovery.inputsMatch(frm.doc, patch)) patch = null;
            }
        } catch (error) {
            // Native Save remains available when local payload proof is unavailable.
            console.debug("DCO EDIT Save has no exact local checkpoint proof", error);
        }
        operation.editAttempt = {
            name: frm.doc.name,
            modified: snapshot.expected_server_modified,
            internal: Boolean(frm.__almdina_preserve_edit_session_after_save),
            isCurrent,
            revision: current.recovery_revision,
            record: record && record.recovery_revision === current.recovery_revision ? record : null,
            patch,
        };
    }

    async function finishEditSave(frm, operation) {
        const { state, editAttempt: attempt, editAcknowledgment: saved } = operation;
        const session = state.session;
        const current = () => attempt.isCurrent() && states.get(frm) === state
            && session.snapshot().recovery_revision === attempt.revision
            && !state.externalRevisionConflict;
        if (!saved) {
            reportUnconfirmedEditSave(operation);
            return;
        }
        const matches = Boolean(attempt.patch && root.EditRecovery.inputsMatch(saved, attempt.patch, { saved: true }));
        if (attempt.internal) {
            // Only request-bound acknowledgement is authority to advance this token.
            // A newer local revision belongs to its own payload and is retained.
            if (current() && frm.doc.modified === saved.modified && !frm.is_dirty?.()
                && matches) {
                session.advanceExpectedServerModified(saved.modified);
                await flushState(frm, state);
            }
            return;
        }
        if (session.snapshot().recovery_revision > attempt.revision) return;
        if (!matches) {
            if (current() && !frm.is_dirty?.()) releaseEditState(frm, state);
            return;
        }
        const result = await repository().delete(
            { ...session.identity(), target_name: attempt.name },
            attempt.record.recovery_revision,
            attempt.record.official_save_attempted_at
        );
        if (current() && !frm.is_dirty?.()) releaseEditState(frm, state);
        if (!result?.ok) console.debug("Confirmed EDIT checkpoint was retained", result?.error);
    }

    function reportUnconfirmedEditSave(operation) {
        if (operation.editServerError || !operation.editAttempt.isCurrent() || operation.recoveryFeedbackShown) return;
        operation.recoveryFeedbackShown = true;
        const protectedLocally = allCurrentInputsSavedLocally(operation.state);
        frappe.show_alert?.({
            message: protectedLocally
                ? translate("Official save could not be confirmed. The latest changes are saved locally.")
                : translate("Official save could not be confirmed. Keep the order open because local protection is incomplete."),
            indicator: protectedLocally ? "orange" : "red",
        });
    }

    function restoreSaveObserver(frm) {
        const entry = frm && observedSaves.get(frm);
        if (!entry) return false;
        if (frm.save === entry.observed) frm.save = entry.original;
        observedSaves.delete(frm);
        if (entry.operations.size === 0 && observedSaveOperations.get(frm) === entry.operations) {
            observedSaveOperations.delete(frm);
        }
        return true;
    }

    function officialSaveAttemptRevision(snapshot, fallbackRevision = null) {
        if (
            snapshot
            && snapshot.official_save_attempt_revision != null
            && Number.isInteger(Number(snapshot.official_save_attempt_revision))
        ) {
            return Number(snapshot.official_save_attempt_revision);
        }
        if (fallbackRevision != null && Number.isInteger(Number(fallbackRevision))) {
            return Number(fallbackRevision);
        }
        return snapshot ? Number(snapshot.recovery_revision) : null;
    }

    async function reconcilePendingState(frm, state, isCurrent) {
        const reconciledSnapshot = state.session.snapshot();
        const reconciledAttempt = reconciledSnapshot.official_save_attempted_at;
        const attemptRevision = officialSaveAttemptRevision(
            reconciledSnapshot,
            reconciledSnapshot.saved_revision
        );
        const result = await root.ServerReconciliation.reconcileNewCreation(
            state.session.snapshot().draft_id
        );
        if (!isCurrent()) {
            if (result.status === "NOT_FOUND") {
                await clearProvenSaveAttempt(state, reconciledAttempt);
            }
            abortInactiveSave();
        }
        if (result.status === "CREATED") {
            await cleanupConfirmedNewDraft(
                frm,
                state,
                result.door_cutting_order,
                {
                    isCurrent,
                    expectedRevision: attemptRevision,
                    expectedAttemptedAt: reconciledAttempt,
                }
            );
            if (!isCurrent()) abortInactiveSave();
            frappe.validated = false;
            return false;
        }
        const resumed = await state.session.resumeAfterProvenFailure();
        if (!isCurrent()) abortInactiveSave();
        if (!resumed) throw new Error(translate("Could not store the reconciliation result locally."));
        return true;
    }

    async function beforeSave(frm) {
        const hydration = editRestoreInProgress.get(frm);
        if (hydration?.doc === frm.doc) {
            if (!hydration.isCurrent()) abortInactiveSave();
            frappe.validated = false;
            frappe.show_alert?.({ message: translate("Wait for local recovery to finish before saving."), indicator: "orange" });
            return;
        }
        let state = currentState(frm);
        if (!state && isNew(frm) && !initializations.has(frm)) initializeNewForm(frm);
        const initialization = !state && isNew(frm) ? initializations.get(frm) : null;
        if (initialization) {
            const isCurrent = activeDocumentGuard(frm);
            await initialization.promise;
            if (!isCurrent()) abortInactiveSave();
            state = currentState(frm);
            const discoveryOwnsForm = initializations.get(frm) === initialization && dialogs.has(frm);
            if (!state && !discoveryOwnsForm) return;
            frappe.validated = false;
            showRecoveryError(
                state
                    ? translate("Local save preparation finished. Press Save again to finish creating the order.")
                    : translate("Choose Continue a local draft or Start a new order before saving.")
            );
            return;
        }
        if (!state) return;
        const saveOperation = bindObservedSaveOperation(frm, state);
        const isCurrent = activeDocumentGuard(frm);
        if (state.externalRevisionConflict) {
            if (!isCurrent()) abortInactiveSave();
            frappe.validated = false;
            showRecoveryError(translate("A newer copy of this draft exists in another tab. Reopen the order to restore it before saving."));
            return;
        }
        state.saveWasNew = state.mode === "NEW" && isNew(frm);
        if (saveOperation) {
            saveOperation.saveWasNew = state.saveWasNew;
            saveOperation.attemptedAt = null;
            saveOperation.cleanupAttemptedAt = null;
            saveOperation.attemptedRevision = null;
            saveOperation.nativeInsertAllowed = false;
        }
        if (!state.saveWasNew) return prepareEditSave(frm, state, saveOperation, isCurrent);

        if (state.session.snapshot().recovery_revision === 0) {
            state.session.markDirty("DCO");
        }
        const flushed = await flushState(frm, state);
        if (!isCurrent()) abortInactiveSave();
        if (!flushed || flushed.ok !== true) {
            const code = String(flushed && flushed.error && flushed.error.code || "");
            if (["stale_revision", "revision_conflict", "save_attempt_conflict"].includes(code)) {
                quarantineExternalRevision(state, code);
                frappe.validated = false;
                showRecoveryError(
                    code === "save_attempt_conflict"
                        ? translate("Another tab is verifying a save attempt for this draft. Reopen the order to check it.")
                        : translate("A newer copy of this draft exists in another tab. Reopen the order before saving.")
                );
                return;
            }
            // Recovery is fail-safe: the native explicit Save remains usable.
            console.debug("Latest NEW checkpoint could not be flushed before official Save", flushed && flushed.error);
        }
        const current = state.session.snapshot();
        if (current.official_save_state === "PENDING_RECONCILIATION") {
            try {
                if (await reconcilePendingState(frm, state, isCurrent) !== true) return;
            } catch (error) {
                if (error && error.code === INACTIVE_SAVE_ERROR) throw error;
                if (!isCurrent()) abortInactiveSave();
                frappe.validated = false;
                notifyUnconfirmedOfficialSave(state, saveOperation);
                return;
            }
        }
        frm.doc.recovery_creation_token = state.session.snapshot().draft_id;
        const preAttempt = state.session.snapshot();
        if (saveOperation) {
            saveOperation.cleanupAttemptedAt = preAttempt.official_save_attempted_at;
            saveOperation.attemptedRevision = preAttempt.saved_revision;
        }
        const started = await state.session.beginOfficialSave();
        if (saveOperation && started && started.ok === true) {
            saveOperation.attemptedAt = started.value && started.value.official_save_attempted_at;
            saveOperation.cleanupAttemptedAt = saveOperation.attemptedAt;
            saveOperation.attemptedRevision = Number(
                started.value
                && (
                    started.value.official_save_attempt_revision != null
                        ? started.value.official_save_attempt_revision
                        : started.value.recovery_revision
                )
            );
        }
        if (!isCurrent()) {
            if (started && started.ok === true) {
                await clearProvenSaveAttempt(
                    state,
                    started.value && started.value.official_save_attempted_at
                );
            }
            abortInactiveSave();
        }
        if (!started || started.ok !== true) {
            if (started && started.error && started.error.code === "stale_revision") {
                quarantineExternalRevision(state, "stale_revision");
                frappe.validated = false;
                showRecoveryError(translate("A newer copy of this draft exists in another tab. Reopen the order before saving."));
                return;
            }
            if (started && started.error && started.error.code === "save_attempt_conflict") {
                quarantineExternalRevision(state, "save_attempt_conflict");
                frappe.validated = false;
                showRecoveryError(translate("A newer save attempt for this draft exists in another tab. Reopen the order to check it."));
                return;
            }
            // The server-side unique token still protects retries in this form;
            // local recovery failure must not disable ordinary explicit Save.
            console.debug("NEW official Save could not persist its local reconciliation marker", started && started.error);
        }
        if (saveOperation) saveOperation.nativeInsertAllowed = true;
    }

    async function afterSave(frm) {
        const state = currentState(frm);
        if (!state) return;
        if (state.saveWasNew && state.mode === "NEW") {
            const operations = observedSaveOperations.get(frm);
            if (operations && [...operations].some((operation) => (
                operation.state === state && operation.saveWasNew
            ))) {
                // Native Frappe after_save can observe a synced permanent doc
                // before the Save Promise settles. Capture that proof on the
                // in-flight operation so later Promise resolution can clean up
                // safely even if the form object was reused afterward.
                markObservedSaveAcknowledged(frm, state);
                return;
            }
            const snapshot = state.session.snapshot();
            const permanentName = permanentDocumentName(frm);
            const token = String(frm.doc && frm.doc.recovery_creation_token || "").trim();
            const acknowledged = Boolean(
                !isNew(frm)
                && permanentName
                && token
                && token === String(snapshot.draft_id || "").trim()
            );
            if (acknowledged) {
                await cleanupConfirmedNewDraft(frm, state, permanentName, {
                    expectedRevision: officialSaveAttemptRevision(
                        snapshot,
                        snapshot.saved_revision
                    ),
                    expectedAttemptedAt: snapshot.official_save_attempted_at,
                });
            } else {
                state.session.markPendingReconciliation();
                notifyUnconfirmedOfficialSave(state);
            }
            return;
        }
    }

    const orderHandlers = {
        onload(frm) {
            if (isNew(frm)) return initializeNewForm(frm);
            if (!root.EditRecovery) return ensureState(frm);
        },
        onload_post_render(frm) {
            if (!isNew(frm)) initializeEditForm(frm);
        },
        refresh(frm) {
            if (isNew(frm)) return initializeNewForm(frm);
            if (!root.EditRecovery) return ensureState(frm);
            if (!frm.cscript?.is_onload) initializeEditForm(frm);
        },
        almdina_edit_session_changed(frm) {
            ensureWorkspaceSubscriptions(frm);
            captureDirtyWorkspace(frm);
        },
        before_save: beforeSave,
        after_save: afterSave,
    };
    root.Projection.HEADER_FIELDS.forEach((fieldname) => {
        orderHandlers[fieldname] = (frm) => markDirty(frm, "DCO");
    });
    frappe.ui.form.on("Door Cutting Order", orderHandlers);

    const pieceHandlers = {
        pieces_add: (frm) => markDirty(frm, "DCO"),
        pieces_remove: (frm) => markDirty(frm, "DCO"),
        pieces_move: (frm) => markDirty(frm, "DCO"),
    };
    root.Projection.PIECE_FIELDS.forEach((fieldname) => {
        pieceHandlers[fieldname] = (frm) => markDirty(frm, "DCO");
    });
    frappe.ui.form.on("Door Cutting Order Detail", pieceHandlers);

    if (typeof window.addEventListener === "function") {
        window.addEventListener("almdina:plan-workspace-updated", (event) => workspaceChanged(event, "PLAN"));
        window.addEventListener("almdina:cost-workspace-updated", (event) => workspaceChanged(event, "COST"));
        window.addEventListener("almdina:permissions-updated", () => {
            const frm = window.cur_frm;
            if (!frm || frm.doctype !== "Door Cutting Order" || isNew(frm)) return;
            if (!editRecoveryPermission(frm)) {
                dismissEditRecoveryDialog(frm, null, false);
                frm.remove_custom_button?.(translate("Restore order edits"));
            }
        });
        window.addEventListener("pagehide", () => { flushState(window.cur_frm); });
    }
    if (typeof document !== "undefined" && document.addEventListener) {
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") flushState(window.cur_frm);
        });
    }

    root.LocalCheckpoint = Object.freeze({
        ensureState,
        initializeNewForm,
        continueDraft,
        initializeEditForm,
        suspendForDeparture,
        hasPendingEditDecision,
        beforeEditCancel,
        isHydratingEdit,
        markDirty,
        shouldPaintRecoveryStatus,
        flush: flushState,
        snapshot: (frm) => {
            const state = currentState(frm);
            return state ? state.session.snapshot() : null;
        },
        repository,
        assets,
        siteIdentity,
        userIdentity,
        recoveryIdentity,
    });
})();
