(() => {
    "use strict";

    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.CostCheckpoint) return;

    const costStates = new WeakMap();
    const discoveries = new WeakMap();
    const dialogs = new WeakMap();
    const applying = new WeakMap();
    const DISCOVERY_CLEANUP_EFFECT = "cost-recovery-discovery";
    const CHECKPOINT_EFFECT = "cost-recovery-checkpoint";
    const SESSION_EFFECT = "cost-recovery-session";

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") return locale.translate(message, replacements);
        if (typeof __ === "function") return replacements === undefined ? __(message) : __(message, replacements);
        let text = String(message == null ? "" : message);
        if (Array.isArray(replacements)) {
            replacements.forEach((value, index) => {
                text = text.split(`{${index}}`).join(String(value));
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
        const dir = typeof document !== "undefined" && document.documentElement
            ? document.documentElement.getAttribute("dir")
            : "";
        return dir === "ltr" ? "ltr" : "rtl";
    }

    function escapeHtml(value) {
        const text = String(value == null ? "" : value);
        if (frappe.utils && typeof frappe.utils.escape_html === "function") return frappe.utils.escape_html(text);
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

    function checkpointApi() {
        return root.LocalCheckpoint || null;
    }

    function repository() {
        const api = checkpointApi();
        return api && typeof api.repository === "function" ? api.repository() : null;
    }

    function app() {
        return root.CostRecovery || null;
    }

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions || !frm) return false;
        if (typeof permissions.canDocument === "function") return permissions.canDocument(frm, capability) === true;
        return typeof permissions.can === "function" && permissions.can(capability) === true;
    }

    function viewCosts(frm) {
        return can(frm, "view_costs");
    }

    function activeTabFieldname(frm) {
        const active = frm && typeof frm.get_active_tab === "function"
            ? frm.get_active_tab()
            : null;
        const activeFieldname = String(active && active.df && active.df.fieldname || "").trim();
        if (activeFieldname) return activeFieldname;
        return String(
            frm
            && frm.layout
            && frm.layout.current_tab
            && frm.layout.current_tab.df
            && frm.layout.current_tab.df.fieldname
            || ""
        ).trim();
    }

    function costTabIsActive(frm) {
        return activeTabFieldname(frm) === "cost_tab";
    }

    function sameDocumentToken(left, right) {
        return Boolean(
            left && right
            && String(left.identity || "") === String(right.identity || "")
            && Number(left.generation || 0) === Number(right.generation || 0)
        );
    }

    function discoveryContextIsCurrent(frm, discovery) {
        if (!frm || !discovery || discoveries.get(frm) !== discovery) return false;
        const context = documentContext();
        if (context && typeof context.isCurrent === "function"
            && !context.isCurrent(frm, discovery.documentToken)) return false;
        if (context && typeof context.capture === "function"
            && !sameDocumentToken(context.capture(frm), discovery.documentToken)) return false;
        const api = checkpointApi();
        if (!api || String(frm.doc && frm.doc.name || "") !== discovery.identity.target_name) return false;
        if (String(api.siteIdentity() || "") !== discovery.identity.site
            || String(api.userIdentity() || "") !== discovery.identity.user) return false;
        if (!viewCosts(frm)) return false;
        return costTabIsActive(frm);
    }

    function recoveryContextError() {
        const recovery = app();
        if (recovery && typeof recovery.CostRecoveryError === "function") {
            return new recovery.CostRecoveryError(
                "recovery_context_changed",
                "The cost recovery visit is no longer current"
            );
        }
        const error = new Error("The cost recovery visit is no longer current");
        error.code = "recovery_context_changed";
        return error;
    }

    function requireDiscoveryContext(frm, discovery) {
        if (!discoveryContextIsCurrent(frm, discovery)) throw recoveryContextError();
        return true;
    }

    function currentState(frm) {
        const state = costStates.get(frm);
        const context = documentContext();
        if (!state) return null;
        if (context && typeof context.isSameDocument === "function" && !context.isSameDocument(frm, state.documentToken)) {
            return null;
        }
        return state;
    }

    function scheduleFlush(frm, state) {
        const context = documentContext();
        const run = () => { flush(frm, state); };
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, CHECKPOINT_EFFECT, run);
            return;
        }
        Promise.resolve().then(run);
    }

    function endSession(frm, state = currentState(frm)) {
        if (!state || costStates.get(frm) !== state) return false;
        costStates.delete(frm);
        const context = documentContext();
        context?.cancelEffect?.(frm, CHECKPOINT_EFFECT);
        context?.cancelEffect?.(frm, SESSION_EFFECT);
        state.session.dispose();
        state.retained = null;
        state.lastParts = null;
        return true;
    }

    function liveInputs(frm, state) {
        const recovery = app();
        const storeOwner = window.AlmdinaCostWorkspaceState;
        const snapshot = storeOwner && typeof storeOwner.snapshot === "function" ? storeOwner.snapshot(frm) : null;
        const offcut = window.AlmdinaCostOffcutAssignmentUX;
        const collected = {
            settings: recovery.changedSettings(snapshot),
            manualPrices: recovery.manualPricesFromPieces(frm && frm.doc && frm.doc.pieces),
            offcutAssignments: offcut && typeof offcut.pendingAssignments === "function"
                ? offcut.pendingAssignments(frm)
                : [],
        };
        return recovery.unionInputs(collected, state && state.retained);
    }

    function settingsSource(snapshot) {
        if (snapshot && snapshot.editing && snapshot.baseline) return snapshot.baseline;
        const order = snapshot && snapshot.data && snapshot.data.order;
        return order || {};
    }

    async function hashSettings(repo, snapshot, guard = null) {
        const source = settingsSource(snapshot);
        const fields = root.Projection.COST_DRAFT_FIELDS;
        if (guard) guard();
        const result = await repo.hashCanonical(
            Object.fromEntries(fields.map((fieldname) => [fieldname, source[fieldname]]))
        );
        if (guard) guard();
        return result;
    }

    async function pieceBaselines(repo, pieces) {
        const policy = window.AlmdinaOrderMutationImpactPolicy;
        const recovery = app();
        const rows = [];
        for (const piece of pieces || []) {
            const key = String(piece && piece.name || "").trim();
            if (!key) continue;
            rows.push({
                piece_key: key,
                basis_hash: await repo.hashCanonical(recovery.pricingBasis(piece, policy)),
            });
        }
        return rows;
    }

    async function captureProjection(frm, state) {
        const recovery = app();
        const repo = repository();
        if (!recovery || !repo || currentState(frm) !== state) {
            throw new Error("The source document or actor for the checkpoint changed");
        }
        const inputs = state.retainOnly
            ? {
                settings: { ...(state.retained && state.retained.draft || {}) },
                manualPrices: [...(state.retained && state.retained.manual_prices || [])],
                offcutAssignments: [...(state.retained && state.retained.offcut_assignments || [])],
            }
            : liveInputs(frm, state);
        if (!recovery.hasInputs(inputs)) {
            throw new Error("COST recovery requires unsaved cost inputs");
        }
        const storeOwner = window.AlmdinaCostWorkspaceState;
        const snapshot = storeOwner && typeof storeOwner.snapshot === "function" ? storeOwner.snapshot(frm) : null;
        const offcut = window.AlmdinaCostOffcutAssignmentUX;
        const savedOffcut = offcut && typeof offcut.savedAssignments === "function" ? offcut.savedAssignments(frm) : [];
        const offcutIds = (savedOffcut || []).map((row) => String(row.piece_instance_id || "")).sort();
        const cost = root.Projection.createCostRecoveryDraft({
            settings: inputs.settings,
            manualPrices: inputs.manualPrices,
            offcutAssignments: inputs.offcutAssignments,
            cutting_plan: snapshot && snapshot.data && snapshot.data.cutting_plan || null,
            normalized_settings_hash: await hashSettings(repo, snapshot),
            order_modified: String(frm.doc && frm.doc.modified || ""),
            offcut_price_usd: settingsSource(snapshot).offcut_price_usd ?? null,
            pieceBaselines: await pieceBaselines(repo, frm.doc && frm.doc.pieces),
            offcut_baseline_hash: await repo.hashCanonical(offcutIds),
        });
        const dco = root.Projection.createDcoInput(frm.doc, {
            pieceKey: (row) => String(row && row.name || "").trim(),
        });
        return {
            payload: root.Projection.createPayload({
                dco,
                dirtyScope: "COST",
                costWorkspaceDraft: cost,
            }),
            asset_refs: [],
            parts: cost,
        };
    }

    function createCostState(frm, recovered) {
        const context = documentContext();
        const repo = repository();
        const factory = root.CheckpointSession;
        const api = checkpointApi();
        const token = context && typeof context.capture === "function" ? context.capture(frm) : null;
        const modified = String(frm.doc && frm.doc.modified || "").trim();
        if (!context || !repo || !factory || !api || !token || !modified) return null;
        const state = {
            documentToken: token,
            retained: null,
            session: null,
            departureFlush: null,
            lastParts: null,
        };
        try {
            state.session = factory.create({
                repository: repo,
                site: api.siteIdentity(),
                user: api.userIdentity(),
                mode: "EDIT",
                draftId: recovered ? String(recovered.draft_id) : repo.createIdentity(),
                tabSessionId: repo.createIdentity(),
                targetName: String(frm.doc.name || "").trim(),
                sessionOriginModified: String(recovered && recovered.session_origin_modified || modified),
                expectedServerModified: String(recovered && recovered.expected_server_modified || modified),
                recoveryRevision: recovered ? Number(recovered.recovery_revision) : 0,
                savedRevision: recovered ? Number(recovered.recovery_revision) : 0,
                dirtyScope: "COST",
                capture: async () => {
                    const captured = await captureProjection(frm, state);
                    if (currentState(frm) === state) state.lastParts = captured.parts;
                    return { payload: captured.payload, asset_refs: captured.asset_refs };
                },
                onStateChange: (snapshot) => {
                    if (currentState(frm) === state && snapshot.state === factory.STATES.ERROR
                        && typeof frappe.show_alert === "function") {
                        frappe.show_alert({
                            message: translate("Could not save the local recovery copy. Keep this page open until the draft is resolved."),
                            indicator: "red",
                        }, 8);
                    }
                },
            });
        } catch (error) {
            console.debug("DCO cost recovery session is unavailable", error);
            return null;
        }
        endSession(frm, costStates.get(frm));
        costStates.set(frm, state);
        if (typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, SESSION_EFFECT, () => {
                if (!state.departureFlush) endSession(frm, state);
            });
        }
        return state;
    }

    function noteInputs(frm) {
        if (applying.has(frm) || !frm || frm.doctype !== "Door Cutting Order") return false;
        const recovery = app();
        if (!recovery || !viewCosts(frm)) return false;
        let state = currentState(frm);
        if (state?.deleting) return false;
        const inputs = liveInputs(frm, null);
        if (!recovery.hasInputs(inputs)) return false;
        state = state || createCostState(frm, null);
        if (!state) return false;
        try {
            if (state.session.snapshot().state === root.CheckpointSession.STATES.RESTORING) return false;
            state.session.markDirty("COST");
            scheduleFlush(frm, state);
            return true;
        } catch (error) {
            console.debug("DCO cost recovery mutation was not checkpointed", error);
            if (typeof frappe.show_alert === "function") {
                frappe.show_alert({
                    message: translate("Could not save the local recovery copy. Keep this page open until the draft is resolved."),
                    indicator: "red",
                }, 8);
            }
            return false;
        }
    }

    function noteStore(frm, snapshot) {
        if (!snapshot || snapshot.editing !== true || snapshot.dirty !== true) return false;
        return noteInputs(frm);
    }

    function flush(frm, state = currentState(frm)) {
        if (!state || state !== currentState(frm)) return Promise.resolve({ ok: true, value: null });
        if (state.flushing) return state.flushing;
        if (state.deleting) return Promise.resolve({ ok: false, error: { code: "delete_in_progress" } });
        state.flushing = state.session.flush().catch((error) => ({
            ok: false,
            error: { code: String(error && error.code || "storage_failure"), message: String(error && error.message || error) },
        })).finally(() => { state.flushing = null; });
        return state.flushing;
    }

    async function deleteDisplayedDraft(frm, discovery, record, ownsDiscovery) {
        const identity = { ...discovery.identity, draft_id: record.draft_id };
        const current = currentState(frm);
        const sessionIdentity = current?.session.identity();
        const state = sessionIdentity
            && current.session.snapshot().target_name === identity.target_name
            && ["site", "user", "target_doctype", "draft_id"]
                .every(key => sessionIdentity[key] === identity[key])
            ? current : null;
        // Pause new flushes while the repository compares the displayed revision.
        if (state) state.deleting = true;
        try {
            if (state?.flushing) await state.flushing;
            if (!ownsDiscovery()) return null;
            const result = await repository().delete(
                identity, record.recovery_revision, record.official_save_attempted_at || null
            );
            if (result?.ok && result.value === true && state) endSession(frm, state);
            return result;
        } finally {
            if (state) state.deleting = false;
        }
    }

    async function protect(frm) {
        const recovery = app();
        const existing = currentState(frm);
        // The route owner already flushed and reports failures when suspending.
        if (existing?.departureFlush) return { ok: true };
        const dirty = existing && existing.session.snapshot().recovery_revision !== existing.session.snapshot().saved_revision;
        const hasLiveInputs = recovery.hasInputs(liveInputs(frm, null));
        if (!hasLiveInputs && !dirty) return { ok: true, empty: true };
        if (hasLiveInputs && !noteInputs(frm)) return { ok: false };
        const state = currentState(frm);
        const result = await flush(frm, state);
        return {
            ok: result.ok === true && state === currentState(frm)
                && recovery.localSaveConfirmed(state?.session.snapshot()),
            result,
        };
    }

    function permissionsFor(frm) {
        const costEdit = window.AlmdinaCostEditSessionUX;
        return {
            view_costs: viewCosts(frm),
            edit_cost_settings: Boolean(costEdit && costEdit.canEditCostSettings && costEdit.canEditCostSettings(frm)),
            edit_offcut_classification: can(frm, "set_offcut_execution_owner"),
        };
    }

    async function officialContext(frm, repo, guard = null) {
        if (guard) guard();
        const storeOwner = window.AlmdinaCostWorkspaceState;
        const snapshot = storeOwner && storeOwner.snapshot ? storeOwner.snapshot(frm) : null;
        const offcut = window.AlmdinaCostOffcutAssignmentUX;
        const savedOffcut = offcut && offcut.savedAssignments ? offcut.savedAssignments(frm) : [];
        const pieces = [];
        for (const piece of frm.doc.pieces || []) {
            if (guard) guard();
            pieces.push({
                piece_key: String(piece.name || ""),
                basis_hash: await repo.hashCanonical(app().pricingBasis(piece, window.AlmdinaOrderMutationImpactPolicy)),
            });
            if (guard) guard();
        }
        const settingsHash = await hashSettings(repo, snapshot, guard);
        if (guard) guard();
        const offcutBaselineHash = await repo.hashCanonical(
            (savedOffcut || []).map((row) => String(row.piece_instance_id || "")).sort()
        );
        if (guard) guard();
        return {
            view_costs: viewCosts(frm),
            modified: String(frm.doc.modified || ""),
            cutting_plan: snapshot && snapshot.data && snapshot.data.cutting_plan || null,
            settings_hash: settingsHash,
            offcut_price_usd: settingsSource(snapshot).offcut_price_usd ?? null,
            offcut_baseline_hash: offcutBaselineHash,
            pieces,
        };
    }

    function userTimestamp(value) {
        if (frappe.datetime && typeof frappe.datetime.str_to_user === "function") return frappe.datetime.str_to_user(value);
        return String(value || "");
    }

    function costDiscoveryHtml(summary, orderName) {
        return `
            <div class="almdina-ui" dir="${uiDirection()}">
                <div class="dco-recovery-intro">
                    <div>${escapeHtml(translate("Order number"))}: <bdi dir="${"ltr"}">${escapeHtml(orderName)}</bdi></div>
                    <div>${escapeHtml(translate("This local cost draft is not saved officially. Allowed inputs will be restored after the current cost is verified, and you must press Save to persist them."))}</div>
                </div>
            </div>
            <article class="dco-recovery-card" data-draft-id="${escapeHtml(summary.draft_id)}">
                <div class="dco-recovery-card__title">${escapeHtml(translate("Local cost draft"))}</div>
                <div><strong>${escapeHtml(translate("Last local save"))}:</strong> <bdi>${escapeHtml(userTimestamp(summary.captured_at))}</bdi></div>
                <div><strong>${escapeHtml(translate("Doors with edited prices"))}:</strong> ${summary.door_count}</div>
                <div><strong>${escapeHtml(translate("Edited special prices"))}:</strong> ${summary.special_count}</div>
                <div><strong>${escapeHtml(translate("Edited offcut inputs"))}:</strong> ${summary.offcut_count}</div>
                ${summary.has_unsupported_inputs
                    ? `<div class="text-warning">${escapeHtml(translate("Some inputs are no longer supported and will remain in the local draft."))}</div>`
                    : ""}
                ${summary.conflict
                    ? `<div class="text-warning">${escapeHtml(translate("The server cost changed after this draft was saved. It will not be applied automatically."))}</div>`
                    : ""}
                <div class="dco-recovery-card__actions almdina-ui">
                    ${uiButton({
                        label: translate(summary.conflict ? "Review cost differences" : "Restore edits"),
                        variant: "primary",
                        size: "btn-sm",
                        attrs: { "data-cost-recovery-action": "continue" },
                    })}
                    ${uiButton({
                        label: translate("Delete draft"),
                        variant: "danger",
                        size: "btn-sm",
                        attrs: { "data-cost-recovery-action": "delete" },
                    })}
                    ${summary.conflict ? uiButton({
                        label: translate("Copy draft data"),
                        variant: "default",
                        size: "btn-sm",
                        attrs: { "data-cost-recovery-action": "copy" },
                    }) : ""}
                </div>
            </article>
        `;
    }

    function hasPendingDecision(frm) {
        const active = discoveries.get(frm);
        return Boolean(
            active
            && active.open
            && active.dialog
            && dialogs.get(frm) === active.dialog
            && discoveryContextIsCurrent(frm, active)
        );
    }

    function closeDialog(frm, discovery = discoveries.get(frm)) {
        const dialog = discovery && discovery.dialog;
        if (!dialog) return false;
        discovery.open = false;
        discovery.dialog = null;
        if (dialogs.get(frm) === dialog) dialogs.delete(frm);
        dialog.__almdinaAllowHide = true;
        if (typeof dialog.hide === "function") dialog.hide();
        return true;
    }

    function releaseDiscovery(frm, discovery, options = {}) {
        if (!discovery) return false;
        discovery.actionInFlight = null;
        closeDialog(frm, discovery);
        if (discoveries.get(frm) === discovery) discoveries.delete(frm);
        if (options.keepApplying !== true && applying.get(frm) === discovery) applying.delete(frm);
        return true;
    }

    async function applyDraft(frm, record, discovery) {
        const recovery = app();
        const repo = repository();
        const guard = () => requireDiscoveryContext(frm, discovery);
        guard();
        const identity = {
            ...discovery.identity,
            draft_id: record.draft_id,
        };
        const selected = await repo.read(identity);
        guard();
        if (!selected || selected.ok !== true || !selected.value) {
            throw new recovery.CostRecoveryError("storage_unavailable", "The selected local draft could not be verified");
        }
        if (selected.value.recovery_revision !== record.recovery_revision || selected.value.payload_hash !== record.payload_hash) {
            throw new recovery.CostRecoveryError("stale_revision", "The local cost draft changed in another tab");
        }
        const cost = recovery.validateRecord(selected.value, identity);
        const permissions = {
            ...permissionsFor(frm),
            official: await officialContext(frm, repo, guard),
        };
        guard();
        const plan = recovery.applyPlan(cost, permissions);
        if (plan.blocked) {
            const error = new recovery.CostRecoveryError(plan.code, "The cost draft cannot be applied");
            error.plan = plan;
            error.cost = cost;
            throw error;
        }
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        let startedSession = null;
        applying.set(frm, discovery);
        try {
            guard();
            const started = coordinator && typeof coordinator.start === "function"
                ? await coordinator.start(frm, "cost")
                : false;
            guard();
            if (started !== true) {
                throw new recovery.CostRecoveryError("session_unavailable", "The cost edit session could not be started");
            }
            const coordinatorSnapshot = coordinator && typeof coordinator.snapshot === "function"
                ? coordinator.snapshot(frm)
                : null;
            startedSession = coordinatorSnapshot && coordinatorSnapshot.activeKind === "cost"
                ? {
                    kind: "cost",
                    document: discovery.documentToken,
                    sessionGeneration: coordinatorSnapshot.sessionGeneration,
                }
                : null;
            if (!startedSession || typeof coordinator.isSessionCurrent !== "function"
                || !coordinator.isSessionCurrent(frm, startedSession)) {
                throw recoveryContextError();
            }
            guard();
            const store = window.AlmdinaCostWorkspaceState && window.AlmdinaCostWorkspaceState.storeFor
                ? window.AlmdinaCostWorkspaceState.storeFor(frm)
                : null;
            if (store && Object.keys(plan.settings).length) store.patchDraft(plan.settings);
            const prices = window.AlmdinaCostPermissionsUX;
            if (prices && typeof prices.restorePendingPrices === "function") prices.restorePendingPrices(frm, plan.prices);
            const offcut = window.AlmdinaCostOffcutAssignmentUX;
            if (offcut && typeof offcut.restorePending === "function") offcut.restorePending(frm, plan.offcut);
            const sessionUx = window.AlmdinaCostEditSessionUX;
            if (sessionUx && typeof sessionUx.sync === "function") sessionUx.sync(frm);
            const state = createCostState(frm, selected.value);
            if (state) state.retained = plan.retained;
            if (state && state.session.beginRestore()) state.session.completeRestore();
            guard();
            releaseDiscovery(frm, discovery, { keepApplying: true });
            return true;
        } catch (error) {
            if (startedSession && coordinator && typeof coordinator.isSessionCurrent === "function"
                && coordinator.isSessionCurrent(frm, startedSession)
                && typeof coordinator.cancel === "function") {
                try {
                    await coordinator.cancel(frm, "cost", { rollbackStart: true });
                } catch (cancelError) { /* the verified local draft remains available */ }
            }
            throw error;
        } finally {
            if (applying.get(frm) === discovery) applying.delete(frm);
        }
    }

    function showDialog(frm, discovery, record, summary) {
        requireDiscoveryContext(frm, discovery);
        if (discovery.dialog && dialogs.get(frm) === discovery.dialog) return discovery.dialog;
        const dialog = new frappe.ui.Dialog({
            title: translate("Restore cost edits"),
            static: true,
            fields: [{ fieldtype: "HTML", fieldname: "cost_recovery_draft", options: costDiscoveryHtml(summary, frm.doc.name) }],
        });
        dialogs.set(frm, dialog);
        discovery.dialog = dialog;
        discovery.open = true;
        dialog.onhide = () => {
            if (dialog.__almdinaAllowHide || dialogs.get(frm) !== dialog) return;
            discovery.open = false;
            discovery.dialog = null;
            dialogs.delete(frm);
            if (discoveries.get(frm) === discovery) discoveries.delete(frm);
        };
        dialog.show();
        if (dialog.$wrapper && typeof dialog.$wrapper.attr === "function") dialog.$wrapper.attr("dir", uiDirection());
        const wrapper = dialog.$wrapper && dialog.$wrapper.get ? dialog.$wrapper.get(0) : dialog.$wrapper;
        if (!wrapper || typeof wrapper.addEventListener !== "function") return dialog;
        const ownsDiscovery = () => Boolean(
            discoveryContextIsCurrent(frm, discovery)
            && discovery.dialog === dialog
            && dialogs.get(frm) === dialog
            && discovery.record === record
        );
        const buttons = () => typeof wrapper.querySelectorAll === "function"
            ? [...wrapper.querySelectorAll("[data-cost-recovery-action]")]
            : [];
        const lockButtons = (locked) => buttons().forEach((actionButton) => {
            actionButton.disabled = locked;
        });
        const beginAction = (action) => {
            if (discovery.actionInFlight || !ownsDiscovery()) return false;
            discovery.actionInFlight = { action, draftId: String(record.draft_id) };
            lockButtons(true);
            return true;
        };
        const releaseAction = () => {
            discovery.actionInFlight = null;
            if (ownsDiscovery()) lockButtons(false);
        };
        wrapper.addEventListener("click", async (event) => {
            const button = event.target.closest("[data-cost-recovery-action]");
            if (!button || button.disabled || !ownsDiscovery()) return;
            const action = button.dataset.costRecoveryAction;
            if (action === "delete") {
                if (!beginAction(action)) return;
                const remove = async () => {
                    if (!ownsDiscovery()) return;
                    let result;
                    try {
                        result = await deleteDisplayedDraft(frm, discovery, record, ownsDiscovery);
                    } catch (error) {
                        if (!ownsDiscovery()) return;
                        releaseAction();
                        frappe.msgprint(translate("Could not save the local recovery copy. Keep this page open until the draft is resolved."));
                        return;
                    }
                    if (!ownsDiscovery()) return;
                    if (!result?.ok || result.value !== true) {
                        releaseAction();
                        frappe.msgprint(translate("Could not save the local recovery copy. Keep this page open until the draft is resolved."));
                        return;
                    }
                    releaseDiscovery(frm, discovery);
                };
                if (typeof frappe.confirm === "function") {
                    frappe.confirm(translate("Delete this local cost draft permanently?"), remove, () => {
                        if (ownsDiscovery()) releaseAction();
                    });
                } else {
                    releaseAction();
                }
                return;
            }
            if (action === "copy") {
                if (!beginAction(action)) return;
                try {
                    const repo = repository();
                    const identity = { ...discovery.identity, draft_id: record.draft_id };
                    const selected = await repo.read(identity);
                    requireDiscoveryContext(frm, discovery);
                    if (!selected || selected.ok !== true || !selected.value) throw recoveryContextError();
                    const cost = app().validateRecord(selected.value, identity);
                    const text = app().exportReadable(cost, await officialContext(
                        frm,
                        repo,
                        () => requireDiscoveryContext(frm, discovery)
                    ));
                    requireDiscoveryContext(frm, discovery);
                    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
                    if (ownsDiscovery()) {
                        frappe.show_alert({ message: translate("Copied the local cost inputs."), indicator: "green" });
                    }
                } catch (error) {
                    if (ownsDiscovery() && (!error || error.code !== "permission_denied")) {
                        frappe.msgprint(translate("Could not copy the local cost inputs."));
                    }
                } finally {
                    releaseAction();
                }
                return;
            }
            if (action !== "continue") return;
            if (!beginAction(action)) return;
            try {
                await applyDraft(frm, record, discovery);
            } catch (error) {
                if (!ownsDiscovery()) return;
                if (error && (error.code === "cost_conflict" || error.code === "permission_denied")) {
                    const card = wrapper.querySelector(".dco-recovery-card");
                    if (card && error.plan && error.plan.conflicts) {
                        const panel = document.createElement("section");
                        panel.setAttribute("data-cost-recovery-conflict", "true");
                        panel.innerHTML = `<div class="text-warning"><strong>${escapeHtml(translate("Server version conflict"))}</strong></div><ul>${
                            error.plan.conflicts.map((conflict) => `<li>${escapeHtml(conflictLabel(conflict))}</li>`).join("")
                        }</ul>`;
                        card.appendChild(panel);
                    }
                    releaseAction();
                    return;
                }
                frappe.msgprint(translate("Could not restore the draft"));
                releaseAction();
            }
        });
        return dialog;
    }

    function conflictLabel(conflict) {
        if (conflict.code === "piece_missing") return translate("A priced door is no longer on the order.");
        if (conflict.code === "pricing_basis") return translate("The pricing basis of door {0} changed.", [conflict.piece_key]);
        if (conflict.code === "cutting_plan") return translate("The cutting plan used by this cost changed.");
        if (conflict.code === "offcut_identity" || conflict.code === "offcut_price") return translate("The offcut pieces changed.");
        if (conflict.code === "cost_settings") return translate("The official cost settings changed.");
        return translate("The official order version changed.");
    }

    function initialize(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order" || !root.CostRecovery
            || !viewCosts(frm) || !costTabIsActive(frm)) return Promise.resolve(null);
        const repo = repository();
        const api = checkpointApi();
        const context = documentContext();
        const documentToken = context && typeof context.capture === "function" ? context.capture(frm) : null;
        if (!repo || !api || !documentToken) return Promise.resolve(null);
        const identity = {
            ...api.recoveryIdentity("discovery"),
            site: String(api.siteIdentity() || ""),
            user: String(api.userIdentity() || ""),
            target_name: String(frm.doc && frm.doc.name || ""),
        };
        if (!identity.site || !identity.user || !identity.target_name) return Promise.resolve(null);

        const active = discoveries.get(frm);
        if (active && discoveryContextIsCurrent(frm, active)) {
            if (active.open && active.dialog && dialogs.get(frm) === active.dialog) return active.promise;
            if (active.promise) return active.promise;
        }

        if (active) releaseDiscovery(frm, active);
        const discovery = {
            actionInFlight: null,
            dialog: null,
            documentToken,
            identity,
            open: false,
            promise: null,
            record: null,
        };
        discoveries.set(frm, discovery);
        if (typeof context.registerCleanup === "function") {
            context.registerCleanup(frm, DISCOVERY_CLEANUP_EFFECT, () => {
                if (discoveries.get(frm) === discovery) releaseDiscovery(frm, discovery);
            });
        }
        const guard = () => requireDiscoveryContext(frm, discovery);
        discovery.promise = (async () => {
            try {
                guard();
                const result = await app().discover(repo, identity);
                guard();
                if (!result || result.ok !== true || !result.value.records.length) return null;
                const record = result.value.records[0];
                discovery.record = record;
                const cost = app().validateRecord(record, { ...identity, draft_id: record.draft_id });
                guard();
                const official = await officialContext(frm, repo, guard);
                guard();
                const conflict = app().assessRestore(cost, official).ok !== true;
                const counts = app().summarize(cost);
                const summary = {
                    ...counts,
                    draft_id: record.draft_id,
                    captured_at: record.captured_at,
                    conflict,
                };
                guard();
                return showDialog(frm, discovery, record, summary);
            } catch (error) {
                if (error && error.code !== "recovery_context_changed") {
                    console.debug("DCO cost recovery discovery skipped an unreadable draft", error && error.code);
                }
                return null;
            } finally {
                if (!discovery.open && discoveries.get(frm) === discovery) {
                    discoveries.delete(frm);
                }
            }
        })();
        return discovery.promise;
    }

    async function blockUntilDecision(frm) {
        const active = discoveries.get(frm);
        if (active && applying.get(frm) === active) return false;
        if (hasPendingDecision(frm)) return true;
        await initialize(frm);
        return hasPendingDecision(frm);
    }

    async function suspend(frm) {
        const discovery = discoveries.get(frm);
        if (discovery) releaseDiscovery(frm, discovery);
        const state = currentState(frm);
        if (!state) return { ok: true, value: null };
        state.departureFlush = flush(frm, state);
        const result = await state.departureFlush;
        if (currentState(frm) !== state) {
            endSession(frm, state);
            return result;
        }
        const confirmed = app().localSaveConfirmed(state.session.snapshot());
        if (!result || result.ok !== true || !confirmed && state.session.snapshot().state === "ERROR") {
            frappe.show_alert?.({
                message: translate("The cost was not saved, and the latest inputs could not be confirmed on this device. Keep this page open and try again."),
                indicator: "red",
            }, 8);
        }
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        if (coordinator && typeof coordinator.cancel === "function" && coordinator.snapshot && coordinator.snapshot(frm).activeKind === "cost") {
            await coordinator.cancel(frm, "cost");
        } else {
            const store = window.AlmdinaCostWorkspaceState && window.AlmdinaCostWorkspaceState.storeFor
                ? window.AlmdinaCostWorkspaceState.storeFor(frm)
                : null;
            if (store && store.snapshot && store.snapshot().editing) store.cancelEdit();
        }
        endSession(frm, state);
        return result || { ok: false };
    }

    async function prepareOfficialSave(frm) {
        const recovery = app();
        const existing = currentState(frm);
        const snapshot = existing && existing.session.snapshot();
        const dirty = Boolean(
            snapshot
            && Number(snapshot.recovery_revision || 0) !== Number(snapshot.saved_revision || 0)
        );
        const hasLive = Boolean(recovery && recovery.hasInputs(liveInputs(frm, null)));
        if (!hasLive && !dirty) {
            return { ok: true, empty: true, revision: null, parts: null };
        }
        const state = existing || createCostState(frm, null);
        if (!state) return { ok: false };
        noteInputs(frm);
        const flushed = await flush(frm, state);
        const saved = state.session.snapshot();
        const confirmed = recovery.localSaveConfirmed(saved);
        if (!confirmed) {
            const flushCode = flushed && flushed.error && flushed.error.code || "";
            if (flushCode === "api_unavailable") {
                return { ok: true, empty: true, revision: null, parts: null };
            }
            frappe.show_alert?.({
                message: translate("The cost was not saved, and the latest inputs could not be confirmed on this device. Keep this page open and try again."),
                indicator: "red",
            }, 8);
            return { ok: false, flushed };
        }
        return {
            ok: true,
            revision: saved.saved_revision,
            parts: state.lastParts,
        };
    }

    async function finishOfficialSave(frm, attempt, proof) {
        const state = currentState(frm);
        if (!attempt || attempt.empty === true || attempt.ok !== true || !state || !proof) {
            return { action: "retain" };
        }
        const before = state.session.snapshot();
        if (Number(before.recovery_revision || 0) !== Number(before.saved_revision || 0)) {
            const flushed = await flush(frm, state);
            if (!flushed || flushed.ok !== true || !app().localSaveConfirmed(state.session.snapshot())) {
                return { action: "retain" };
            }
        }
        const current = state.lastParts || attempt.parts;
        if (!current) return { action: "retain" };
        const remaining = app().subtractProof(current, attempt.parts || current, proof);
        const decision = app().cleanupDecision(state.session.snapshot(), remaining);
        if (decision.action === "delete") {
            const removed = await repository().delete(
                state.session.identity(),
                decision.expectedRevision,
                null
            );
            if (!removed || removed.ok !== true) return { action: "retain" };
            endSession(frm, state);
            return decision;
        }
        if (!remaining) return { action: decision.action || "retain" };
        state.retained = remaining;
        state.retainOnly = true;
        try {
            state.session.markDirty("COST");
            const written = await flush(frm, state);
            if (!written || written.ok !== true) return { action: "retain", payload: remaining };
        } finally {
            state.retainOnly = false;
        }
        return { action: "retain", payload: remaining };
    }

    function notifyOffline(frm, savedLocally) {
        frappe.show_alert?.({
            message: translate(savedLocally
                ? "Cost inputs were saved on this device. Check the connection and press Save again."
                : "The cost was not saved, and the latest inputs could not be confirmed on this device. Keep this page open and try again."),
            indicator: savedLocally ? "orange" : "red",
        }, 8);
    }

    if (typeof window.addEventListener === "function") {
        window.addEventListener("pagehide", () => { flush(window.cur_frm); });
        window.addEventListener("almdina:permissions-updated", () => {
            const frm = window.cur_frm;
            if (!frm || viewCosts(frm)) return;
            const discovery = discoveries.get(frm);
            if (discovery) releaseDiscovery(frm, discovery);
        });
    }
    if (typeof document !== "undefined" && document.addEventListener) {
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") flush(window.cur_frm);
        });
    }

    root.CostCheckpoint = Object.freeze({
        noteInputs,
        noteStore,
        initialize,
        hasPendingDecision,
        blockUntilDecision,
        suspend,
        flush,
        protect,
        endSession,
        prepareOfficialSave,
        finishOfficialSave,
        notifyOffline,
        costDiscoveryHtml,
        conflictLabel,
    });
})();
