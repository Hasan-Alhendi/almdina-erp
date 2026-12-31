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
                text = text.split(`{${index}}`).join(String(value));
            });
        }
        return text;
    }

    if (window.AlmdinaCostEditSessionUX) return;

    const COST_SETTING_FIELDS = Object.freeze([
        "board_rate_usd",
        "cutting_cost_per_board_usd",
    ]);
    const OFFCUT_PRICE_FIELD = "offcut_price_usd";
    const REQUIRED_COST_LABELS = Object.freeze({
        board_rate_usd: "Board price",
        cutting_cost_per_board_usd: "Cutting charge / board",
    });
    const STATUS_KEY = "__almdinaFocusedCostStatus";
    const STATUS_OWNER_KEY = "__almdinaFocusedCostStatusOwnerInstalled";

    function documentContext() {
        return window.AlmdinaDocumentContext || null;
    }

    function captureDocument(frm) {
        const context = documentContext();
        if (context && typeof context.capture === "function") {
            return context.capture(frm);
        }
        return Object.freeze({
            name: String(frm && frm.doc && frm.doc.name || ""),
        });
    }

    function documentStillCurrent(frm, token) {
        const context = documentContext();
        if (context && typeof context.isCurrent === "function") {
            return context.isCurrent(frm, token);
        }
        return Boolean(
            window.cur_frm === frm
            && String(frm && frm.doc && frm.doc.name || "") === String(token && token.name || "")
        );
    }

    function stateOwner() {
        return window.AlmdinaCostWorkspaceState || null;
    }

    function storeFor(frm) {
        const owner = stateOwner();
        return owner && typeof owner.storeFor === "function" ? owner.storeFor(frm) : null;
    }

    function editor() {
        return window.AlmdinaWorkspaceFieldEditor || null;
    }

    function presenterAdapter() {
        return window.AlmdinaCostWorkspacePresenterAdapter || null;
    }

    function priceOwner() {
        return window.AlmdinaCostPermissionsUX || null;
    }

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        if (!permissions) return false;
        if (frm && typeof permissions.canDocument === "function") {
            return Boolean(permissions.canDocument(frm, capability));
        }
        return typeof permissions.can === "function" && Boolean(permissions.can(capability));
    }

    function baseDocumentEditable(frm) {
        if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order") return false;
        if (frm.is_new && frm.is_new()) return false;
        if (Number(frm.doc.docstatus || 0) !== 0) return false;
        if (String(frm.doc.revision_state || "Current") === "Superseded") return false;
        return true;
    }

    function serverAllowsCostSettingsEdit(frm) {
        const state = workspaceSnapshot(frm);
        if (!state || state.status !== "ready" || !state.data) return null;
        if (!Object.prototype.hasOwnProperty.call(state.data, "can_edit_cost_settings")) {
            return null;
        }
        return Boolean(state.data.can_edit_cost_settings);
    }

    function canEditCostSettings(frm) {
        if (!baseDocumentEditable(frm)) return false;
        if (!hasCostSettingsCapability(frm)) return false;
        // The snapshot is the same effective document-level decision enforced by
        // the financial command. Missing/stale authority fails closed until reload.
        return serverAllowsCostSettingsEdit(frm) === true;
    }

    function hasCostSettingsCapability(frm) {
        return Boolean(can(frm, "view_costs") && can(frm, "edit_cost_settings"));
    }

    function canEditPiecePrices(frm) {
        return canEditCostSettings(frm);
    }

    function canEditCostWorkspace(frm) {
        return canEditCostSettings(frm);
    }

    function workspaceSnapshot(frm) {
        const store = storeFor(frm);
        return store ? store.snapshot() : null;
    }

    function isEditing(frm) {
        const state = workspaceSnapshot(frm);
        return Boolean(state && state.editing);
    }

    function costSettingsMayWrite() {
        // A5.2 keeps native DCO financial fields read-only. Detached workspace
        // controls own the editable draft instead of the Frappe document model.
        return false;
    }

    function installNativeStatusOwner(field) {
        if (!field || !field.df || field.df[STATUS_OWNER_KEY]) return;
        const df = field.df;
        const previousGetStatus = typeof df.get_status === "function" ? df.get_status : null;
        df.get_status = function almdinaFocusedCostFieldStatus(control) {
            if (this.hidden || this.hidden_due_to_dependency) return "None";
            if (previousGetStatus) {
                const previousStatus = previousGetStatus.call(this, control);
                if (previousStatus === "None") return "None";
            }
            return this[STATUS_KEY] === "Write" ? "Write" : "Read";
        };
        df[STATUS_OWNER_KEY] = true;
    }

    function applyFieldAccess(frm) {
        if (!frm || !frm.fields_dict) return false;
        COST_SETTING_FIELDS.forEach((fieldname) => {
            const field = frm.fields_dict[fieldname];
            if (!field || !field.df) return;
            installNativeStatusOwner(field);
            field.df[STATUS_KEY] = "Read";
            if (typeof field.refresh === "function") field.refresh();
        });
        return true;
    }

    function signalEditChanged(frm) {
        if (frm && typeof frm.trigger === "function") {
            frm.trigger("almdina_edit_session_changed");
        }
    }

    function currentSettings(frm) {
        const owner = stateOwner();
        return owner && typeof owner.settings === "function" ? owner.settings(frm) : null;
    }

    async function ensureLoaded(frm) {
        const owner = stateOwner();
        const state = workspaceSnapshot(frm);
        if (state && state.status === "ready") return state;
        if (!owner || typeof owner.load !== "function") return state;
        return owner.load(frm);
    }

    function markRequiredDraftControls(frm) {
        COST_SETTING_FIELDS.forEach((fieldname) => {
            const field = frm && frm.fields_dict && frm.fields_dict[fieldname];
            const wrapper = field && field.$wrapper;
            if (!wrapper || !wrapper.length) return;
            const control = wrapper.find(".almdina-workspace-field-editor .form-control").first();
            if (!control || !control.length) return;
            control.attr("required", "required");
            control.attr("aria-required", "true");
        });
    }

    function mountDraftControls(frm) {
        if (!canEditCostSettings(frm)) {
            unmountDraftControls(frm);
            return false;
        }
        const store = storeFor(frm);
        const fieldEditor = editor();
        const state = store && store.snapshot();
        if (!store || !fieldEditor || !state || !state.editing) return false;
        fieldEditor.mount(frm, COST_SETTING_FIELDS, state.draft || {}, (patch) => {
            store.patchDraft(patch);
        });
        markRequiredDraftControls(frm);
        mountOffcutPriceControl(frm, state);
        return true;
    }

    function offcutPriceInput(frm) {
        const field = frm && frm.fields_dict && frm.fields_dict.order_cost_invoice_html;
        const wrapper = field && field.$wrapper;
        if (!wrapper || !wrapper.length) return null;
        const input = wrapper.find("[data-offcut-price-input]").first();
        return input && input.length ? input : null;
    }

    function mountOffcutPriceControl(frm, state) {
        if (!state || !state.draft || !state.draft.offcut_price_applicable) {
            unmountOffcutPriceControl(frm);
            return false;
        }
        const input = offcutPriceInput(frm);
        if (!input) return false;
        const value = state.draft[OFFCUT_PRICE_FIELD] ?? 0;
        input.off(".almdinaOffcutPrice");
        input.val(value);
        input.prop("disabled", false);
        input.prop("readOnly", false);
        input.on("input.almdinaOffcutPrice", event => {
            const store = storeFor(frm);
            if (store) store.patchDraft({ [OFFCUT_PRICE_FIELD]: event.currentTarget.value });
        });
        return true;
    }

    function unmountOffcutPriceControl(frm) {
        const input = offcutPriceInput(frm);
        if (!input) return false;
        input.off(".almdinaOffcutPrice");
        input.prop("disabled", true);
        input.prop("readOnly", true);
        const settings = currentSettings(frm);
        const value = settings && Object.prototype.hasOwnProperty.call(settings, OFFCUT_PRICE_FIELD)
            ? settings[OFFCUT_PRICE_FIELD]
            : (frm && frm.doc ? frm.doc[OFFCUT_PRICE_FIELD] : 0);
        input.val(value ?? 0);
        return true;
    }

    function unmountDraftControls(frm) {
        const fieldEditor = editor();
        if (fieldEditor && typeof fieldEditor.unmount === "function") {
            fieldEditor.unmount(frm, COST_SETTING_FIELDS);
        }
        unmountOffcutPriceControl(frm);
    }

    function projectCurrent(frm) {
        const adapter = presenterAdapter();
        if (adapter && typeof adapter.project === "function") adapter.project(frm);
    }

    function draftControlValue(frm, fieldname, draft) {
        const field = frm && frm.fields_dict && frm.fields_dict[fieldname];
        const wrapper = field && field.$wrapper;
        const control = wrapper && wrapper.length
            ? wrapper.find(".almdina-workspace-field-editor .form-control").first()
            : null;
        if (control && control.length) return control.val();
        return draft ? draft[fieldname] : null;
    }

    function captureCostSettings(frm, draft) {
        const values = Object.fromEntries(
            COST_SETTING_FIELDS.map((fieldname) => [
                fieldname,
                draftControlValue(frm, fieldname, draft),
            ])
        );
        const input = offcutPriceInput(frm);
        if (input && input.length) {
            values[OFFCUT_PRICE_FIELD] = input.val();
        } else if (draft && Object.prototype.hasOwnProperty.call(draft, OFFCUT_PRICE_FIELD)) {
            values[OFFCUT_PRICE_FIELD] = draft[OFFCUT_PRICE_FIELD];
        }
        return values;
    }

    function normalizeCostSettings(values) {
        const normalized = Object.fromEntries(
            COST_SETTING_FIELDS.map((fieldname) => {
                const raw = values ? values[fieldname] : null;
                if (raw === null || raw === undefined || String(raw).trim() === "") {
                    return [fieldname, raw];
                }
                return [fieldname, Number(raw)];
            })
        );
        if (values && Object.prototype.hasOwnProperty.call(values, OFFCUT_PRICE_FIELD)) {
            normalized[OFFCUT_PRICE_FIELD] = Number(values[OFFCUT_PRICE_FIELD] || 0);
        }
        return normalized;
    }

    function validateRequiredCostSettings(frm, values) {
        const missing = COST_SETTING_FIELDS.filter((fieldname) => {
            const value = values ? values[fieldname] : null;
            return value === null || value === undefined || String(value).trim() === "";
        });
        if (!missing.length) return true;

        const labels = missing.map((fieldname) => REQUIRED_COST_LABELS[fieldname] || fieldname);
        frappe.msgprint({
            title: translate("Required fields"),
            message: translate("Enter these cost-page values before saving: {0}", [
                labels.map(label => translate(label)).join(", "),
            ]),
            indicator: "orange",
        });
        const fieldEditor = editor();
        if (fieldEditor && typeof fieldEditor.focus === "function") {
            fieldEditor.focus(frm, missing[0]);
        }
        return false;
    }

    function validSavedSnapshot(payload) {
        return Boolean(
            payload
            && payload.order
            && Object.prototype.hasOwnProperty.call(payload.order, "board_rate_usd")
            && Object.prototype.hasOwnProperty.call(payload.order, "cutting_cost_per_board_usd")
        );
    }

    function pendingPricePieces(frm) {
        const owner = priceOwner();
        if (!owner || typeof owner.pendingPricePieces !== "function") return [];
        return owner.pendingPricePieces(frm) || [];
    }

    function pendingRaw(frm, pieceName) {
        const piece = (frm && frm.doc && frm.doc.pieces || []).find((row) => row && row.name === pieceName);
        return piece && Object.prototype.hasOwnProperty.call(piece, "__almdina_pending_price_raw")
            ? String(piece.__almdina_pending_price_raw)
            : null;
    }

    function pendingSpecialPrices(frm) {
        const owner = priceOwner();
        if (!owner || typeof owner.pendingSpecialPrices !== "function") return [];
        return owner.pendingSpecialPrices(frm) || [];
    }

    function clearPendingSpecialPrices(frm) {
        const owner = priceOwner();
        if (owner && typeof owner.clearPendingSpecialPrices === "function") {
            owner.clearPendingSpecialPrices(frm);
        }
    }

    async function flushPendingPriceEdits(frm, options = {}) {
        const owner = priceOwner();
        if (!owner || typeof owner.flushPendingPriceEdits !== "function") return false;
        return Boolean(await owner.flushPendingPriceEdits(frm, options));
    }

    function costRecoveryCheckpoint() {
        return window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.CostCheckpoint;
    }

    async function officialWriteReachable() {
        const api = window.AlmdinaCostWorkspaceAPI;
        if (api && typeof api.officialWriteReachable === "function") {
            return Boolean(await api.officialWriteReachable());
        }
        return typeof navigator === "undefined" || navigator.onLine !== false;
    }

    function notifyLocalCostSave(frm, costAttempt) {
        const costRecovery = costRecoveryCheckpoint();
        if (costRecovery && typeof costRecovery.notifyOffline === "function") {
            costRecovery.notifyOffline(frm, Boolean(costAttempt && costAttempt.ok && !costAttempt.empty));
        }
        return false;
    }

    function pendingManualPrices(frm) {
        return (frm && frm.doc && frm.doc.pieces || []).flatMap((piece) => {
            const kind = piece && piece.__almdina_pending_price_edit;
            if (kind !== "special" && kind !== "clipped" || !piece || !piece.name) return [];
            const raw = pendingRaw(frm, piece.name);
            return [{
                piece_key: piece.name,
                kind,
                input_state: raw == null || raw.trim() === "" ? "cleared" : "modified",
                raw_value: raw == null ? "" : raw,
            }];
        });
    }

    function hasUnsavedCostEdits(frm) {
        if (pendingManualPrices(frm).length) return true;
        const offcutUx = window.AlmdinaCostOffcutAssignmentUX;
        if (offcutUx && typeof offcutUx.hasPending === "function" && offcutUx.hasPending(frm)) {
            return true;
        }
        const store = storeFor(frm);
        const state = store && store.snapshot();
        if (!state || state.editing !== true) return false;
        const captured = captureCostSettings(frm, state.draft || {});
        const payload = normalizeCostSettings(captured);
        const committed = normalizeCostSettings(currentSettings(frm) || {});
        return JSON.stringify(payload) !== JSON.stringify(committed);
    }

    function closeEditingWithoutSaving(frm) {
        const store = storeFor(frm);
        if (store && store.snapshot() && store.snapshot().editing) {
            store.cancelEdit();
        }
        unmountDraftControls(frm);
        projectCurrent(frm);
        applyFieldAccess(frm);
        sync(frm);
        signalEditChanged(frm);
        return true;
    }

    function resumeEditingForRemainingPrices(frm) {
        // Workspace commit applies the confirmed snapshot and closes edit mode.
        // Remaining clipped writes are a later command, so the same session must
        // stay open until those pending markers are confirmed or the user cancels.
        if (!pendingManualPrices(frm).length) return false;
        const store = storeFor(frm);
        if (!store) return false;
        if (!isEditing(frm)) {
            const seed = currentSettings(frm);
            if (!seed || !store.beginEdit(seed)) return false;
        }
        sync(frm);
        signalEditChanged(frm);
        return isEditing(frm);
    }

    function settleCostRecovery(frm, attempt, proof) {
        const costRecovery = costRecoveryCheckpoint();
        if (!costRecovery || typeof costRecovery.finishOfficialSave !== "function") return null;
        return costRecovery.finishOfficialSave(frm, attempt, proof);
    }

    async function discardPendingPriceEdits(frm, options = {}) {
        const owner = priceOwner();
        if (!owner || typeof owner.discardPendingPriceEdits !== "function") return false;
        return Boolean(await owner.discardPendingPriceEdits(frm, options));
    }

    function sessionIsCurrent(frm, sessionContext) {
        if (!sessionContext) return documentStillCurrent(frm, captureDocument(frm));
        const coordinator = editSessionCoordinator();
        return Boolean(
            coordinator
            && typeof coordinator.isSessionCurrent === "function"
            && coordinator.isSessionCurrent(frm, sessionContext)
        );
    }

    async function startEditing(frm, sessionContext = null) {
        // A read-only snapshot is needed to obtain the server's document-level
        // decision. Local capability checks may start that GET, but never grant
        // the edit session until the returned decision is true.
        if (!baseDocumentEditable(frm) || !hasCostSettingsCapability(frm)) {
            frappe.msgprint(translate("You do not have permission to edit the cost or special-door prices for this document."));
            return false;
        }
        if (frm.is_dirty && frm.is_dirty()) {
            frappe.msgprint(translate("Save or cancel the current order edits before opening cost editing."));
            return false;
        }
        const costRecovery = window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.CostCheckpoint;
        if (costRecovery && typeof costRecovery.blockUntilDecision === "function") {
            const blocked = await costRecovery.blockUntilDecision(frm);
            if (!sessionIsCurrent(frm, sessionContext)) return false;
            if (blocked) {
                frappe.msgprint(translate("Restore or delete the local cost draft before editing the cost."));
                return false;
            }
        }

        const token = captureDocument(frm);
        try {
            await ensureLoaded(frm);
        } catch (error) {
            if (!documentStillCurrent(frm, token)) return false;
            console.error("Cost workspace load failed while starting edit", error);
            frappe.msgprint({
                title: translate("Could not load the cost"),
                message: translate("Could not load the current cost data. Reload the order and try again."),
                indicator: "red",
            });
            return false;
        }
        if (!documentStillCurrent(frm, token)) return false;
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!canEditCostWorkspace(frm)) {
            frappe.msgprint(translate("Your permissions or this document state no longer allow editing this section."));
            return false;
        }

        const store = storeFor(frm);
        const seed = currentSettings(frm);
        if (!store || !seed) {
            frappe.msgprint(translate("Could not load the current cost data."));
            return false;
        }

        const started = store.beginEdit(seed);
        const startedState = store.snapshot();
        if (!started || !startedState || startedState.editing !== true) {
            frappe.msgprint({
                title: translate("Could not start editing"),
                message: translate("The cost data is not ready for editing. Try again after loading finishes."),
                indicator: "orange",
            });
            return false;
        }

        // Reconcile the Cost-owned controls synchronously from the canonical store
        // before broadcasting the edit-state change to page/visual owners.
        sync(frm);
        revealCostSettings(frm);
        signalEditChanged(frm);
        if (canEditCostSettings(frm)) {
            const fieldEditor = editor();
            if (fieldEditor && typeof fieldEditor.focus === "function") {
                fieldEditor.focus(frm, "board_rate_usd");
            }
        }
        return true;
    }

    async function cancelEditing(frm, sessionContext = null) {
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!isEditing(frm)) return false;
        const token = captureDocument(frm);
        const isCurrent = () => documentStillCurrent(frm, token) && sessionIsCurrent(frm, sessionContext);
        const store = storeFor(frm);
        const costRecovery = costRecoveryCheckpoint();
        if (!sessionContext?.rollbackStart && typeof costRecovery?.protect === "function") {
            const protectedCopy = await costRecovery.protect(frm);
            if (!isCurrent()) return false;
            if (!protectedCopy.ok) {
                const discard = await new Promise(resolve => {
                    if (typeof frappe.confirm !== "function") return resolve(false);
                    frappe.confirm(
                        translate("The latest changes could not be saved locally. Discard the current form changes and keep any previous local draft?"),
                        () => resolve(true),
                        () => resolve(false)
                    );
                });
                if (!discard || !isCurrent()) return false;
            }
        }
        costRecovery?.endSession?.(frm);
        window.AlmdinaCostOffcutAssignmentUX?.clearPending?.(frm);
        if (store) store.cancelEdit();
        unmountDraftControls(frm);

        // Cancel restores the authoritative snapshot already held by the store.
        // Discard inline price markers without starting a network read that could
        // compete with the edit-session transition.
        await discardPendingPriceEdits(frm, { refresh: false });
        if (!documentStillCurrent(frm, token)) return false;
        if (!sessionIsCurrent(frm, sessionContext)) return false;

        sync(frm);
        signalEditChanged(frm);
        return true;
    }

    async function saveEditing(frm, sessionContext = null) {
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        if (!isEditing(frm)) return false;
        if (!canEditCostWorkspace(frm)) {
            await cancelEditing(frm, sessionContext);
            if (!sessionIsCurrent(frm, sessionContext)) return false;
            if (window.cur_frm === frm) {
                frappe.msgprint(translate("Your permissions or this document state no longer allow editing this section."));
            }
            return false;
        }

        const token = captureDocument(frm);
        const orderName = String(frm.doc.name || "");
        const store = storeFor(frm);
        const state = store && store.snapshot();
        const owner = stateOwner();
        if (!store || !state) return false;
        if (!hasUnsavedCostEdits(frm)) {
            return closeEditingWithoutSaving(frm);
        }

        const costRecovery = costRecoveryCheckpoint();
        let costAttempt = null;
        if (costRecovery && typeof costRecovery.prepareOfficialSave === "function") {
            costAttempt = await costRecovery.prepareOfficialSave(frm);
            if (!documentStillCurrent(frm, token) || !sessionIsCurrent(frm, sessionContext)) return false;
            if (costAttempt && costAttempt.ok === false) return false;
        }

        const offcutUx = window.AlmdinaCostOffcutAssignmentUX;
        let pendingOffcutPrice = null;
        const hasPendingOffcut = Boolean(
            offcutUx
            && typeof offcutUx.hasPending === "function"
            && offcutUx.hasPending(frm)
        );
        if (hasPendingOffcut) {
            // Capture the price before the classification mutation refreshes the
            // read projection; then restore the edit draft before saving settings.
            const capturedBeforeOffcut = captureCostSettings(frm, state.draft || {});
            pendingOffcutPrice = capturedBeforeOffcut.offcut_price_usd;
            store.replaceDraft(normalizeCostSettings(capturedBeforeOffcut));
            if (!(await officialWriteReachable())) {
                return notifyLocalCostSave(frm, costAttempt);
            }
            let savedOffcut = false;
            try {
                savedOffcut = await offcutUx.savePending(frm);
            } catch (error) {
                return notifyLocalCostSave(frm, costAttempt);
            }
            if (!savedOffcut) {
                if (!(await officialWriteReachable())) {
                    return notifyLocalCostSave(frm, costAttempt);
                }
                return false;
            }
            await settleCostRecovery(frm, costAttempt, {
                settings: false,
                special: [],
                clipped: [],
                offcut: true,
            });
            if (!documentStillCurrent(frm, token)) return false;
            if (!sessionIsCurrent(frm, sessionContext)) return false;
            sync(frm);
            // The aggregate OFFCUT price is valid only while at least one
            // physical piece remains FACTORY→FACTORY. Clear the hidden draft
            // value before saving a new non-factory classification.
            if (typeof offcutUx.hasFactorySelection === "function"
                && !offcutUx.hasFactorySelection(frm)) {
                pendingOffcutPrice = 0;
                const priceInput = offcutPriceInput(frm);
                if (priceInput && priceInput.length) priceInput.val(0);
                store.patchDraft({ [OFFCUT_PRICE_FIELD]: 0 });
            }
        }

        if (canEditCostSettings(frm)) {
            const api = window.AlmdinaCostWorkspaceAPI;
            if (!api || typeof api.saveWorkspace !== "function") return false;

            // Capture the visible controls exactly once. Validation, dirty detection,
            // and transport all consume this same payload so the UI can never show
            // one value while the workspace saves a stale draft.
            const currentState = store.snapshot() || state;
            // Keep the original capture contract explicit for static lifecycle checks.
            // const captured = captureCostSettings(frm, state.draft || {});
            const captured = captureCostSettings(frm, currentState.draft || {});
            if (pendingOffcutPrice !== null && pendingOffcutPrice !== undefined
                && String(pendingOffcutPrice).trim() !== "") {
                captured.offcut_price_usd = pendingOffcutPrice;
            }
            const payload = normalizeCostSettings(captured);
            store.replaceDraft(payload);
            const pending = store.snapshot();
            const specialPrices = pendingSpecialPrices(frm);
            // replaceDraft() stores the transport payload, which omits read-only
            // draft keys such as offcut_price_applicable. Compare against the
            // committed settings so a remaining-price retry does not resend a
            // workspace write that already succeeded.
            const settingsChanged = JSON.stringify(payload)
                !== JSON.stringify(normalizeCostSettings(currentSettings(frm) || {}));

            if (pending.dirty && !canEditCostSettings(frm)) {
                frappe.msgprint({
                    title: translate("Missing permission"),
                    message: translate("You do not have permission to edit cost settings."),
                    indicator: "orange",
                });
                return false;
            }

            if (pending.dirty && !validateRequiredCostSettings(frm, captured)) {
                return false;
            }

            if (pending.dirty || specialPrices.length) {
                if (!settingsChanged && !specialPrices.length) {
                    // Confirmed workspace values are already committed. Continue
                    // with any remaining independent price writes.
                } else {
                    const sentSpecial = specialPrices.map((row) => ({
                        piece_key: row.piece_name,
                        kind: "special",
                        input_state: (pendingRaw(frm, row.piece_name) || "").trim() === "" ? "cleared" : "modified",
                        raw_value: pendingRaw(frm, row.piece_name) ?? String(row.unit_price_usd ?? ""),
                    }));
                    if (!documentStillCurrent(frm, token) || !sessionIsCurrent(frm, sessionContext)) return false;
                    const expectedModified = String(
                        currentState.data && currentState.data.order_modified
                        || frm.doc.modified
                        || ""
                    ).trim();
                    if (!expectedModified) {
                        frappe.msgprint({
                            title: translate("Could not save the cost"),
                            message: translate("Could not verify the current order revision. Reload the order and try again."),
                            indicator: "red",
                        });
                        return false;
                    }
                    if (!(await officialWriteReachable())) {
                        return notifyLocalCostSave(frm, costAttempt);
                    }
                    let saved;
                    try {
                        saved = await api.saveWorkspace(
                            orderName,
                            {
                                cost_settings: pending.dirty ? payload : null,
                                special_prices: specialPrices,
                            },
                            expectedModified
                        );
                    } catch (error) {
                        return notifyLocalCostSave(frm, costAttempt);
                    }
                    if (!documentStillCurrent(frm, token)) return false;
                    if (!sessionIsCurrent(frm, sessionContext)) return false;
                    if (!validSavedSnapshot(saved)) {
                        frappe.msgprint({
                            title: translate("Could not save the cost"),
                            message: translate("The server did not return the saved cost data. Editing was not closed."),
                            indicator: "red",
                        });
                        await settleCostRecovery(frm, costAttempt, null);
                        return false;
                    }
                    const prices = priceOwner();
                    const workspaceProof = window.AlmdinaDcoRecovery
                        && window.AlmdinaDcoRecovery.CostRecovery
                        && window.AlmdinaDcoRecovery.CostRecovery.proofFromWorkspaceResponse(
                            { settings: pending.dirty, special: sentSpecial },
                            saved
                        );
                    if (prices && typeof prices.clearAcknowledgedPrices === "function") {
                        prices.clearAcknowledgedPrices(frm, sentSpecial);
                    } else {
                        clearPendingSpecialPrices(frm);
                    }
                    await settleCostRecovery(frm, costAttempt, workspaceProof);
                    if (owner && typeof owner.commit === "function") {
                        owner.commit(frm, saved);
                    } else {
                        store.commit(saved);
                    }
                    const approvalUx = window.AlmdinaFinalPriceApprovalUX;
                    if (approvalUx && typeof approvalUx.consumeInvalidationSignal === "function") {
                        approvalUx.consumeInvalidationSignal(frm, saved, token);
                    }
                    resumeEditingForRemainingPrices(frm);
                }
            } else if (!pendingManualPrices(frm).length) {
                store.cancelEdit();
            }
        } else if (!pendingManualPrices(frm).length) {
            // Price-only authority owns no board/cutting settings draft.
            store.cancelEdit();
        }

        if (!documentStillCurrent(frm, token)) return false;
        if (!sessionIsCurrent(frm, sessionContext)) return false;
        const sentPrices = pendingManualPrices(frm);
        if (sentPrices.length && !(await officialWriteReachable())) {
            resumeEditingForRemainingPrices(frm);
            return notifyLocalCostSave(frm, costAttempt);
        }

        // Clipped-corner pricing keeps its independent command. Special prices
        // were already part of the unified Cost save above; flush only remaining
        // clipped edits and reload one authoritative snapshot.
        let flushedPrices = true;
        if (sentPrices.length) {
            if (!(await officialWriteReachable())) {
                resumeEditingForRemainingPrices(frm);
                return notifyLocalCostSave(frm, costAttempt);
            }
            try {
                flushedPrices = await flushPendingPriceEdits(frm, { refresh: false });
            } catch (error) {
                flushedPrices = false;
                notifyLocalCostSave(frm, costAttempt);
            }
            if (!documentStillCurrent(frm, token)) return false;
            if (!sessionIsCurrent(frm, sessionContext)) return false;
            const still = new Set(pendingManualPrices(frm).map((row) => `${row.kind}:${row.piece_key}`));
            const provenPrices = sentPrices.filter((row) => !still.has(`${row.kind}:${row.piece_key}`));
            if (provenPrices.length) {
                await settleCostRecovery(frm, costAttempt, {
                    settings: false,
                    special: provenPrices.filter((row) => row.kind === "special"),
                    clipped: provenPrices.filter((row) => row.kind === "clipped"),
                    offcut: false,
                });
            }
            if (!flushedPrices) {
                resumeEditingForRemainingPrices(frm);
                return false;
            }
            if (store.snapshot() && store.snapshot().editing) {
                store.cancelEdit();
            }
            unmountDraftControls(frm);
            projectCurrent(frm);
            applyFieldAccess(frm);
            if (owner && typeof owner.load === "function") {
                await owner.load(frm, { force: true });
                if (!documentStillCurrent(frm, token)) return false;
                if (!sessionIsCurrent(frm, sessionContext)) return false;
            } else {
                projectCurrent(frm);
            }
        } else {
            unmountDraftControls(frm);
            projectCurrent(frm);
            applyFieldAccess(frm);
        }

        sync(frm);
        signalEditChanged(frm);
        frappe.show_alert({
            message: translate("The cost and special door price edits were saved and the section returned to read-only."),
            indicator: "green",
        }, 5);
        return true;
    }

    function coordinatorSnapshot(frm) {
        const coordinator = editSessionCoordinator();
        return coordinator && typeof coordinator.snapshot === "function"
            ? coordinator.snapshot(frm)
            : null;
    }

    function isCoordinatorStartingCost(frm) {
        const snap = coordinatorSnapshot(frm);
        return Boolean(snap && snap.activeKind === "cost" && snap.phase === "starting");
    }

    function revealCostSettings(frm) {
        const layout = window.AlmdinaCostPageLayoutUX;
        if (layout && typeof layout.revealSettings === "function") {
            layout.revealSettings(frm);
            return true;
        }
        if (layout && typeof layout.enhance === "function") {
            layout.enhance(frm);
            return true;
        }
        return false;
    }

    function sync(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        // The coordinator emits "starting" before beginEdit. A read-mode
        // reconcile here would refresh/unmount relocated native rate fields
        // while the Cost HTML shell still hosts them.
        if (!isEditing(frm) && isCoordinatorStartingCost(frm)) return;
        if (isEditing(frm) && !canEditCostWorkspace(frm)) {
            const coordinator = editSessionCoordinator();
            if (coordinator && typeof coordinator.activeKind === "function" && coordinator.activeKind(frm) === "cost") {
                coordinator.cancel(frm, "cost");
                return;
            }
            const store = storeFor(frm);
            if (store) store.cancelEdit();
            unmountDraftControls(frm);
            // Permission/state loss must not leave an unsaved local price marker
            // that can later leak into another edit session. No authoritative GET
            // is needed: the stored snapshot already owns the read projection.
            const recovery = window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.CostCheckpoint;
            const protectedCopy = recovery && typeof recovery.protect === "function"
                ? recovery.protect(frm)
                : Promise.resolve();
            protectedCopy.finally(() => {
                discardPendingPriceEdits(frm, { refresh: false }).catch((error) => {
                    console.debug("Could not discard pending Cost price edits", error);
                });
            });
            projectCurrent(frm);
            applyFieldAccess(frm);
            signalEditChanged(frm);
            return;
        }
        if (isEditing(frm)) {
            applyFieldAccess(frm);
            if (canEditCostSettings(frm)) {
                mountDraftControls(frm);
            } else {
                unmountDraftControls(frm);
            }
            return;
        }
        unmountDraftControls(frm);
        projectCurrent(frm);
        applyFieldAccess(frm);
    }

    function schedule(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        const context = documentContext();
        if (context && typeof context.scheduleFrame === "function") {
            context.scheduleFrame(frm, "cost-settings-edit-session", () => sync(frm));
            return;
        }
        if (window.requestAnimationFrame) {
            window.requestAnimationFrame(() => {
                if (window.cur_frm === frm) sync(frm);
            });
            return;
        }
        if (window.cur_frm === frm) sync(frm);
    }

    frappe.ui.form.on("Door Cutting Order", {
        onload_post_render(frm) { schedule(frm); },
        refresh(frm) { schedule(frm); },
        almdina_edit_session_changed(frm) { schedule(frm); },
    });

    ["almdina:permissions-updated", "almdina:cost-workspace-updated"].forEach((eventName) => {
        window.addEventListener(eventName, () => {
            const frm = window.cur_frm;
            if (frm && frm.doctype === "Door Cutting Order") schedule(frm);
        });
    });

    function editSessionCoordinator() {
        return window.AlmdinaDcoEditSessionCoordinator || null;
    }

    function coordinated(command, frm, fallback) {
        const coordinator = editSessionCoordinator();
        if (!coordinator || typeof coordinator[command] !== "function") return fallback(frm);
        return coordinator[command](frm, "cost");
    }

    const coordinator = editSessionCoordinator();
    if (coordinator && typeof coordinator.register === "function") {
        coordinator.register("cost", {
            canStart: canEditCostWorkspace,
            start: startEditing,
            save: saveEditing,
            cancel: cancelEditing,
            isDirty(frm) {
                const state = workspaceSnapshot(frm);
                return Boolean(state && state.dirty);
            },
        });
    }

    window.AlmdinaCostEditSessionUX = Object.freeze({
        COST_SETTING_FIELDS,
        canEditCostSettings,
        canEditPiecePrices,
        canEditCostWorkspace,
        isEditing,
        costSettingsMayWrite,
        startEditing: frm => coordinated("start", frm, startEditing),
        cancelEditing: frm => coordinated("cancel", frm, cancelEditing),
        saveEditing: frm => coordinated("save", frm, saveEditing),
        applyFieldAccess,
        captureCostSettings,
        normalizeCostSettings,
        validateRequiredCostSettings,
        sync,
        schedule,
    });
})();
