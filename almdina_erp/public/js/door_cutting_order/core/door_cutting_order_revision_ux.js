(() => {
    "use strict";

    const DRAFT_LIKE = new Set(["Draft", "Pending Review", "Rejected"]);
    const TERMINAL = new Set(["Delivered", "Cancelled"]);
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

    const EDIT_LABEL = "Edit order";
    const SAVE_LABEL = "Save";
    const LEGACY_CONFIRM_EDIT_LABEL = "اعتماد التعديل";
    const LEGACY_EDIT_ORDER_LABEL = "تعديل الطلب";
    const LEGACY_REVISION_GROUP = "نسخ الطلب";
    const LEGACY_LIFECYCLE_GROUP = "دورة الطلب";
    const checkpointIntents = new WeakMap();
    const nativeEditVisits = new WeakMap();

    function captureSaveVisit(frm) {
        const context = window.AlmdinaDocumentContext;
        const token = context?.capture(frm);
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        const generation = coordinator?.snapshot(frm).sessionGeneration;
        const name = frm.doc.name;
        return {
            name,
            modified: frm.doc.modified,
            isCurrent: () => frm.doc?.name === name
                && (!context || context.isCurrent(frm, token))
                && generation === coordinator?.snapshot(frm).sessionGeneration,
        };
    }

    function finishCheckpointIntent(frm, intent) {
        if (checkpointIntents.get(frm) !== intent) return;
        checkpointIntents.delete(frm);
        frm.__almdina_preserve_edit_session_after_save = false;
    }

    function acknowledgedSaveVersion(frm, visit, response) {
        if (!visit.isCurrent()) return null;
        const saved = response?.docs?.find?.(doc =>
            doc.doctype === frm.doctype && doc.name === visit.name
            && doc.modified && doc.modified !== visit.modified && doc.modified === frm.doc.modified);
        return saved?.modified || null;
    }

    function editLabel() {
        return translate(EDIT_LABEL);
    }

    function saveLabel() {
        return translate(SAVE_LABEL);
    }

    function revisionGroup() {
        return translate("Order copies");
    }
    const ORDER_INPUT_FIELDS = [
        "customer",
        "order_date",
        "external_reference",
        "order_notes",
        "board_description",
        "board_length_cm",
        "board_width_cm",
        "default_edge_type",
        "edge_color",
    ];

    function can(frm, capability) {
        const permissions = window.AlmdinaPermissions;
        return Boolean(
            permissions &&
            (
                typeof permissions.canDocument === "function"
                    ? permissions.canDocument(frm, capability)
                    : permissions.can(capability)
            )
        );
    }

    function permissionsResolved() {
        const permissions = window.AlmdinaPermissions;
        return Boolean(
            permissions
            && typeof permissions.version === "function"
            && permissions.version() > 0
        );
    }

    function nativeMayEdit(frm) {
        if (!frm || typeof frm.has_perm !== "function") return false;
        try {
            return Boolean(frm.has_perm("write"));
        } catch (error) {
            return false;
        }
    }

    function canShowEditAction(frm) {
        if (!frm || !frm.doc || frm.is_new()) return false;
        if (Number(frm.doc.docstatus || 0) !== 0) return false;
        if (revisionState(frm) === "Superseded") return false;
        if (String(frm.doc.current_production_stage || "").trim()) return false;
        if ((frm.doc.status || "Draft") !== "Draft") return false;
        if (permissionsResolved()) return canOfferEditSession(frm);
        return can(frm, "edit_order") || nativeMayEdit(frm);
    }

    function primaryActionLabel(frm) {
        const wrapper = frm && frm.page && frm.page.wrapper;
        const root = wrapper && (wrapper.nodeType ? wrapper : wrapper[0]);
        if (!root || typeof root.querySelector !== "function") return "";
        const button = root.querySelector(".page-actions .primary-action, .primary-action");
        return String(button && button.textContent || "").replace(/\s+/g, " ").trim();
    }

    function setPrimaryActionMode(frm, mode, label = "", handler = null, disabled = true) {
        const currentLabel = primaryActionLabel(frm);
        const changingBetweenEditModes = Boolean(
            label === editLabel()
            && currentLabel === editLabel()
            && ["edit", "edit-pending"].includes(mode)
            && ["edit", "edit-pending"].includes(frm.__almdinaPrimaryActionMode)
        );
        if (changingBetweenEditModes) {
            frm.__almdinaPrimaryActionMode = mode;
            frm.save_disabled = Boolean(disabled);
            return;
        }
        if (
            frm.__almdinaPrimaryActionMode === mode
            && currentLabel === label
        ) {
            frm.save_disabled = Boolean(disabled);
            return;
        }

        frm.__almdinaPrimaryActionMode = mode;
        if (disabled && typeof frm.disable_save === "function") {
            frm.disable_save();
        } else {
            frm.save_disabled = Boolean(disabled);
            if (frm.page && typeof frm.page.clear_primary_action === "function") {
                frm.page.clear_primary_action();
            }
        }
        if (frm.toolbar) frm.toolbar.current_status = null;
        if (label && frm.page && typeof frm.page.set_primary_action === "function") {
            frm.page.set_primary_action(label, handler);
        }
    }

    function revisionState(frm) {
        return (frm && frm.doc && frm.doc.revision_state) || "Current";
    }

    function documentGeneration(frm) {
        return Number(frm && frm._almdinaDocumentContextGeneration || 0);
    }

    function sessionStore() {
        frappe.provide("frappe.almdina");
        if (!frappe.almdina._orderEditSessions) {
            frappe.almdina._orderEditSessions = Object.create(null);
        }
        return frappe.almdina._orderEditSessions;
    }

    function sessionEntry(name) {
        if (!name) return null;
        const store = sessionStore();
        const raw = store[name];
        if (!raw) return null;
        if (raw === true) {
            store[name] = { active: true, recalculated: false };
            return store[name];
        }
        return raw;
    }

    function currentOrderRouteName() {
        const route = (typeof frappe.get_route === "function" && frappe.get_route()) || [];
        if (route[0] !== "Form" || route[1] !== "Door Cutting Order" || !route[2]) {
            return null;
        }
        return route.slice(2).join("/");
    }

    function cachedOrderForm() {
        const page =
            frappe.views
            && frappe.views.formview
            && frappe.views.formview["Door Cutting Order"];
        return (page && page.frm) || null;
    }

    function isEditSessionActive(frm) {
        if (!frm || !frm.doc) return false;
        if (frm.is_new()) return true;
        // After leaving the form, the cached Form object must stay locked even if
        // a stale store entry still exists until the next hydrate pass.
        if (frm.__almdina_edit_session_abandoned) return false;
        if (frm.__almdina_edit_session) {
            const sessionOrder = frm.__almdina_edit_session_order;
            if (sessionOrder && sessionOrder !== frm.doc.name) return false;
            return true;
        }
        const entry = sessionEntry(frm.doc.name);
        return Boolean(entry && entry.active && entry.sticky);
    }

    function setEditSession(frm, active, options = {}) {
        if (!frm) return;
        const enabled = Boolean(active);
        frm.__almdina_edit_session = enabled;
        const name = frm.doc && frm.doc.name;
        if (enabled) {
            frm.__almdina_edit_session_abandoned = false;
            frm.__almdina_edit_session_order = name || null;
            frm.__almdina_edit_session_generation = documentGeneration(frm);
        } else {
            frm.__almdina_edit_session_order = null;
            frm.__almdina_edit_session_generation = null;
        }
        if (!name || frm.is_new()) {
            if (!enabled) {
                frm.__almdina_recalc_after_edit = false;
            }
            return;
        }
        if (enabled) {
            let recalculated = false;
            if (options.resetRecalc === true) {
                recalculated = false;
            } else if (options.recalculated === true) {
                recalculated = true;
            } else {
                const previous = sessionEntry(name);
                recalculated = Boolean(previous && previous.recalculated);
            }
            const previous = sessionEntry(name);
            sessionStore()[name] = {
                active: true,
                recalculated,
                generation: documentGeneration(frm),
                // sticky survives one in-form save/reload only (plan checkpoint).
                sticky: options.sticky === true || Boolean(previous && previous.sticky),
            };
            frm.__almdina_recalc_after_edit = recalculated;
        } else {
            delete sessionStore()[name];
            frm.__almdina_recalc_after_edit = false;
        }
    }

    function abandonStoredEditSession(name, frm = null) {
        if (!name) return;
        delete sessionStore()[name];
        const targets = [];
        if (frm) targets.push(frm);
        const cached = cachedOrderForm();
        if (cached && targets.indexOf(cached) === -1) targets.push(cached);
        targets.forEach(target => {
            const sameDoc =
                (target.doc && target.doc.name === name)
                || target.docname === name
                || target.__almdina_edit_session_order === name;
            if (!sameDoc) return;
            target.__almdina_edit_session = false;
            target.__almdina_edit_session_order = null;
            target.__almdina_edit_session_generation = null;
            target.__almdina_recalc_after_edit = false;
            target.__almdina_preserve_edit_session_after_save = false;
            target.__almdina_edit_session_abandoned = true;
        });
    }

    function shouldPreserveEditSessionAcrossNavigation(frm) {
        // In-form save/reload (plan checkpoint) must keep the session.
        // Leaving the form / switching documents must not.
        return Boolean(frm && frm.__almdina_preserve_edit_session_after_save);
    }

    function markEditSessionSticky(frm) {
        if (!frm || !frm.doc || !frm.doc.name || frm.is_new()) return;
        // Checkpoint sticky must never *open* an edit session. It only preserves
        // one that the user already started with Edit.
        if (
            !frm.__almdina_edit_session
            || frm.__almdina_edit_session_abandoned
            || frm._almdinaDocumentVisitDeparted
            || frm.__almdina_edit_session_order !== frm.doc.name
            || Number(frm.__almdina_edit_session_generation) !== documentGeneration(frm)
        ) {
            return;
        }
        const entry = sessionEntry(frm.doc.name) || {
            active: true,
            recalculated: Boolean(frm.__almdina_recalc_after_edit),
        };
        entry.active = true;
        entry.sticky = true;
        entry.generation = documentGeneration(frm);
        entry.recalculated = Boolean(
            entry.recalculated || frm.__almdina_recalc_after_edit
        );
        sessionStore()[frm.doc.name] = entry;
        frm.__almdina_edit_session = true;
        frm.__almdina_edit_session_order = frm.doc.name;
        frm.__almdina_edit_session_abandoned = false;
    }

    function ensureLockedPrimaryAction(frm) {
        if (!frm || frm.is_new()) return;
        frm.__almdina_edit_session = false;
        frm.__almdina_edit_session_order = null;
        frm.__almdina_edit_session_abandoned = false;
        frm.__almdina_recalc_after_edit = false;
        const name = frm.doc && frm.doc.name;
        if (name) delete sessionStore()[name];
        applyEditableFields(frm);
        schedulePrimaryActionSync(frm);
    }

    function captureEditSessionPresence(frm) {
        return Boolean(
            frm
            && frm.doc
            && frm.__almdina_edit_session
            && !frm.__almdina_edit_session_abandoned
            && frm.__almdina_edit_session_order === frm.doc.name
        );
    }

    function restorePrimaryAfterPlanEngine(frm, wasEditing) {
        if (!frm) return;
        if (wasEditing) {
            schedulePrimaryActionSync(frm);
            return;
        }
        ensureLockedPrimaryAction(frm);
    }

    function hydrateEditSession(frm) {
        if (!frm || !frm.doc) return;
        if (frm.is_new()) {
            frm.__almdina_edit_session = true;
            frm.__almdina_edit_session_order = null;
            frm.__almdina_edit_session_abandoned = false;
            return;
        }

        const name = frm.doc.name;
        const entry = sessionEntry(name);
        const generation = documentGeneration(frm);

        // One-shot restore after an in-form checkpoint save/reload.
        if (
            entry
            && entry.active
            && entry.sticky
            && Number(entry.generation) === generation
            && !frm._almdinaDocumentVisitDeparted
        ) {
            frm.__almdina_edit_session = true;
            frm.__almdina_edit_session_order = name;
            frm.__almdina_edit_session_generation = generation;
            frm.__almdina_edit_session_abandoned = false;
            frm.__almdina_recalc_after_edit = Boolean(entry.recalculated);
            entry.sticky = false;
            sessionStore()[name] = entry;
            return;
        }

        // Re-entry after leave: always start locked, even if the Form object was cached.
        if (frm.__almdina_edit_session_abandoned || frm._almdinaDocumentVisitDeparted) {
            frm.__almdina_edit_session = false;
            frm.__almdina_edit_session_order = null;
            frm.__almdina_edit_session_generation = null;
            frm.__almdina_recalc_after_edit = false;
            delete sessionStore()[name];
            return;
        }

        // Same visit (user pressed Edit and has not left this order).
        if (
            frm.__almdina_edit_session
            && frm.__almdina_edit_session_order === name
            && Number(frm.__almdina_edit_session_generation) === generation
        ) {
            if (entry && entry.active) {
                frm.__almdina_recalc_after_edit = Boolean(entry.recalculated);
            }
            return;
        }

        frm.__almdina_edit_session = false;
        frm.__almdina_edit_session_order = null;
        frm.__almdina_edit_session_generation = null;
        frm.__almdina_recalc_after_edit = false;
        delete sessionStore()[name];
    }

    const orderVisitEnds = new WeakMap();

    function endOrderVisit(frm) {
        if (!frm || frm.doctype !== "Door Cutting Order" || (typeof frm.is_new === "function" && frm.is_new())) {
            return Promise.resolve(false);
        }
        const existing = orderVisitEnds.get(frm);
        if (existing) return existing;
        const ending = (async () => {
            frm.__almdina_preserve_edit_session_after_save = false;
            const context = window.AlmdinaDocumentContext;
            if (context && typeof context.markVisitDeparted === "function") context.markVisitDeparted(frm);
            try {
                const checkpoint = window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.LocalCheckpoint;
                if (checkpoint && typeof checkpoint.suspendForDeparture === "function") {
                    await checkpoint.suspendForDeparture(frm);
                }
            } finally {
                const name = (frm.doc && frm.doc.name) || frm.docname;
                if (name) abandonStoredEditSession(name, frm);
            }
            return true;
        })().finally(() => {
            if (orderVisitEnds.get(frm) === ending) orderVisitEnds.delete(frm);
        });
        orderVisitEnds.set(frm, ending);
        return ending;
    }

    function adoptHydratedOrderEditSession(frm) {
        if (!isEditSessionActive(frm)) return false;
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        if (!coordinator || typeof coordinator.snapshot !== "function" || typeof coordinator.adoptLegacyEditing !== "function") {
            return false;
        }
        return coordinator.snapshot(frm).phase === "idle"
            && coordinator.adoptLegacyEditing(frm, "order");
    }

    function abandonEditSessionsNotOnRoute() {
        const currentName = currentOrderRouteName();
        const frm = window.cur_frm;
        const preserving =
            Boolean(currentName)
            && frm
            && frm.doctype === "Door Cutting Order"
            && frm.doc
            && frm.doc.name === currentName
            && shouldPreserveEditSessionAcrossNavigation(frm);

        const store = sessionStore();
        Object.keys(store).forEach(name => {
            if (name === currentName) {
                if (preserving) return;
                if (store[name] && store[name].sticky) return;
                if (
                    frm
                    && frm.doc
                    && frm.doc.name === name
                    && frm.__almdina_edit_session
                    && !frm.__almdina_edit_session_abandoned
                ) {
                    return;
                }
                delete store[name];
                return;
            }
            abandonStoredEditSession(
                name,
                frm && frm.doc && frm.doc.name === name ? frm : null
            );
        });

        if (!currentName) {
            const cached = cachedOrderForm();
            if (!cached) return;
            const name = (cached.doc && cached.doc.name) || cached.docname;
            if (name) abandonStoredEditSession(name, cached);
        }
    }

    function installEditSessionAbandonGuard() {
        frappe.provide("frappe.almdina");
        if (frappe.almdina._editSessionAbandonGuardV2) return;
        frappe.almdina._editSessionAbandonGuardV2 = true;

        const syncFromRoute = () => {
            abandonEditSessionsNotOnRoute();
            const frm = window.cur_frm && window.cur_frm.doctype === "Door Cutting Order"
                ? window.cur_frm
                : cachedOrderForm();
            // page-change fires before the first refresh assigns frm.doc.
            // Frappe is_new reads doc.__islocal and must not run on that empty form.
            if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order" || (typeof frm.is_new === "function" && frm.is_new())) return;
            const name = (frm.doc && frm.doc.name) || frm.docname;
            if (name && currentOrderRouteName() !== name) endOrderVisit(frm);
        };

        if (frappe.router && typeof frappe.router.on === "function") {
            frappe.router.on("change", syncFromRoute);
        }
        $(document).on("page-change", syncFromRoute);
        window.setTimeout(syncFromRoute, 0);

        $(document).on("form-unload", (_event, frm) => {
            if (!frm || !frm.doc || frm.doctype !== "Door Cutting Order" || frm.is_new()) return;
            endOrderVisit(frm);
        });
    }

    function markEditSessionRecalculated(frm) {
        if (!frm || !frm.doc || !frm.doc.name || !isEditSessionActive(frm)) return;
        frm.__almdina_recalc_after_edit = true;
        const entry = sessionEntry(frm.doc.name) || { active: true, recalculated: false };
        entry.active = true;
        entry.recalculated = true;
        sessionStore()[frm.doc.name] = entry;
    }

    function invalidateEditSessionRecalculation(frm) {
        if (!frm || !isEditSessionActive(frm)) return;
        frm.__almdina_recalc_after_edit = false;
        frm.doc.plan_needs_recalculation = 1;
        const name = frm.doc && frm.doc.name;
        if (!name) return;
        const entry = sessionEntry(name) || { active: true, recalculated: false };
        entry.active = true;
        entry.recalculated = false;
        sessionStore()[name] = entry;
    }

    function editSessionRecalculated(frm) {
        if (frm && frm.__almdina_recalc_after_edit) return true;
        const entry = frm && frm.doc && sessionEntry(frm.doc.name);
        return Boolean(entry && entry.recalculated);
    }

    function canOfferEditSession(frm) {
        if (!frm || !frm.doc || frm.is_new()) return false;
        if (Number(frm.doc.docstatus || 0) !== 0) return false;
        if (revisionState(frm) === "Superseded") return false;
        if (String(frm.doc.current_production_stage || "").trim()) return false;
        if (!can(frm, "edit_order")) return false;
        // In-place editing is Draft-only; other states need return-to-draft or a revision.
        return (frm.doc.status || "Draft") === "Draft";
    }

    function orderCanEdit(frm) {
        if (!frm || !frm.doc || Number(frm.doc.docstatus || 0) !== 0) return false;
        if (frm.is_new()) return can(frm, "create_order");
        return canOfferEditSession(frm) && isEditSessionActive(frm);
    }

    function canCreateRevision(frm) {
        if (!frm || frm.is_new() || !can(frm, "create_order_revision")) return false;
        const status = frm.doc.status || "Draft";
        if (DRAFT_LIKE.has(status) || TERMINAL.has(status)) return false;
        return revisionState(frm) !== "Superseded";
    }

    function installEditPolicy() {
        frappe.provide("frappe.almdina");
        frappe.almdina.orderCanEdit = orderCanEdit;
        frappe.almdina.isOrderEditSessionActive = isEditSessionActive;
        frappe.almdina.canOfferOrderEditSession = canOfferEditSession;
        frappe.almdina.markOrderEditSessionRecalculated = markEditSessionRecalculated;
        frappe.almdina.invalidateOrderEditSessionRecalculation = invalidateEditSessionRecalculation;
        frappe.almdina.lockOrderEditSession = lockEditSession;
        frappe.almdina.persistOrderEditCheckpoint = persistOrderEditCheckpoint;
    }

    function applyEditableFields(frm) {
        const editable = orderCanEdit(frm);
        frm.toggle_enable(ORDER_INPUT_FIELDS, editable);
        syncPrimaryAction(frm);
    }

    function syncPrimaryAction(frm) {
        if (!frm || !frm.page) return;

        if (frm.is_new()) {
            if (
                frm.__almdinaPrimaryActionMode !== "new"
                || primaryActionLabel(frm) !== saveLabel()
            ) {
                frm.__almdinaPrimaryActionMode = "new";
                frm.save_disabled = false;
                if (frm.toolbar && typeof frm.toolbar.set_primary_action === "function") {
                    frm.toolbar.set_primary_action();
                } else if (typeof frm.enable_save === "function") {
                    frm.enable_save();
                }
            } else {
                frm.save_disabled = false;
            }
            return;
        }

        // On a Draft, never hide the provisional edit affordance while the
        // capability matrix is loading. The label and DOM node stay stable when
        // access becomes authoritative, preventing toolbar shifts at startup.
        if (!permissionsResolved()) {
            if (canShowEditAction(frm)) {
                setPrimaryActionMode(
                    frm,
                    "edit-pending",
                    editLabel(),
                    () => requestEditSession(frm),
                    true
                );
            } else {
                setPrimaryActionMode(frm, "none", "", null, true);
            }
            return;
        }

        if (orderCanEdit(frm)) {
            setPrimaryActionMode(frm, "save", saveLabel(), () => {
                const coordinator = window.AlmdinaDcoEditSessionCoordinator;
                return coordinator && typeof coordinator.save === "function"
                    ? coordinator.save(frm, "order")
                    : commitEditSession(frm);
            }, false);
            return;
        }

        if (canShowEditAction(frm)) {
            setPrimaryActionMode(frm, "edit", editLabel(), () => requestEditSession(frm), true);
            return;
        }

        setPrimaryActionMode(frm, "none", "", null, true);
    }

    function schedulePrimaryActionSync(frm) {
        syncPrimaryAction(frm);
        window.requestAnimationFrame(() => syncPrimaryAction(frm));
    }

    function requestEditSession(frm) {
        if (!permissionsResolved()) {
            frappe.show_alert({
                message: translate("Loading edit permissions..."),
                indicator: "blue",
            }, 3);
            return;
        }
        if (canOfferEditSession(frm)) {
            const checkpoint = window.AlmdinaDcoRecovery && window.AlmdinaDcoRecovery.LocalCheckpoint;
            if (checkpoint && typeof checkpoint.hasPendingEditDecision === "function"
                && checkpoint.hasPendingEditDecision(frm)) {
                if (typeof checkpoint.initializeEditForm === "function") checkpoint.initializeEditForm(frm, true);
                return;
            }
            const coordinator = window.AlmdinaDcoEditSessionCoordinator;
            if (coordinator && typeof coordinator.start === "function") {
                coordinator.start(frm, "order");
            } else {
                enterEditSession(frm);
            }
            return;
        }
        frappe.msgprint(translate(
            "The edit button is available, but the fields open only while the order is in Draft. Use Return to draft first."
        ));
    }

    function removeEditSessionButtons(frm) {
        const labels = [
            editLabel(),
            saveLabel(),
            EDIT_LABEL,
            SAVE_LABEL,
            LEGACY_CONFIRM_EDIT_LABEL,
            LEGACY_EDIT_ORDER_LABEL,
        ];
        const groups = [revisionGroup(), LEGACY_REVISION_GROUP, LEGACY_LIFECYCLE_GROUP];
        labels.forEach((label) => {
            frm.remove_custom_button(label);
            groups.forEach((group) => frm.remove_custom_button(label, group));
        });
    }

    function refreshDependentUx(frm) {
        // Own one measurement recover/paint for this refresh. The edit-session
        // trigger must not also force-replace the table, or a concurrent virtual
        // row materialize (add piece) races the second wipe and orphans a child.
        frm.__almdinaMeasurementRefreshOwned = true;
        try {
            if (typeof frm.trigger === "function") {
                frm.trigger("almdina_edit_session_changed");
                frm.trigger("refresh_plan_controls");
            }
        } finally {
            frm.__almdinaMeasurementRefreshOwned = false;
        }

        const fastEntry = window.AlmdinaDoorCuttingFastEntry;
        if (fastEntry && typeof fastEntry.recover === "function") {
            fastEntry.recover(frm);
        } else if (fastEntry && typeof fastEntry.render === "function") {
            const field = frm.fields_dict && frm.fields_dict.pieces_fast_entry;
            if (field && field.$wrapper) {
                field.$wrapper._dcoForceHtmlReplace = true;
            }
            fastEntry.render(frm);
        }

        if (window.AlmdinaDoorCuttingPlanUX && typeof window.AlmdinaDoorCuttingPlanUX.refresh === "function") {
            window.AlmdinaDoorCuttingPlanUX.refresh(frm);
        }
    }

    function scheduleDependentUxRefresh(frm) {
        if (!frm || frm.__almdinaDependentUxRefreshScheduled) return false;
        frm.__almdinaDependentUxRefreshScheduled = true;

        const run = () => {
            frm.__almdinaDependentUxRefreshScheduled = false;
            if (window.cur_frm && window.cur_frm !== frm) return;
            refreshDependentUx(frm);
        };
        const queueAfterPaint = () => window.setTimeout(run, 0);
        if (typeof window.requestAnimationFrame === "function") {
            window.requestAnimationFrame(queueAfterPaint);
        } else {
            window.setTimeout(run, 0);
        }
        return true;
    }

    function enterEditSession(frm) {
        if (!canOfferEditSession(frm)) {
            frappe.msgprint(translate("The order can be edited only while it is in draft."));
            return;
        }
        setEditSession(frm, true, { resetRecalc: true });
        frm.doc.plan_needs_recalculation = 1;
        frm.__almdina_recalc_after_edit = false;
        applyEditableFields(frm);
        installEditSessionButtons(frm);
        schedulePrimaryActionSync(frm);
        refreshDependentUx(frm);
        frappe.show_alert({
            message: translate("Edit mode is on. Change the pieces and fields, then press Save to apply the edit and lock the fields again."),
            indicator: "blue",
        }, 6);
    }

    function activateEditSessionQuietly(frm) {
        if (!frm || frm.is_new() || isEditSessionActive(frm)) {
            schedulePrimaryActionSync(frm);
            return Boolean(isEditSessionActive(frm));
        }
        if (!canOfferEditSession(frm)) return false;
        setEditSession(frm, true, { resetRecalc: false });
        applyEditableFields(frm);
        installEditSessionButtons(frm);
        schedulePrimaryActionSync(frm);
        refreshDependentUx(frm);
        return true;
    }

    function lockEditSession(frm, options = {}) {
        if (!frm || !isEditSessionActive(frm) || frm.is_new()) return false;
        setEditSession(frm, false);
        applyEditableFields(frm);
        installEditSessionButtons(frm);
        schedulePrimaryActionSync(frm);
        scheduleDependentUxRefresh(frm);
        if (options.silent !== true) {
            frappe.show_alert({
                message: translate("The edit was saved and the fields were locked again. Approving the order or plan for production uses a separate button when needed."),
                indicator: "green",
            }, 6);
        }
        return true;
    }

    async function flushPendingCostPriceEdits(frm) {
        const costUx = window.AlmdinaCostPermissionsUX;
        if (!costUx || typeof costUx.flushPendingPriceEdits !== "function") {
            return false;
        }
        return Boolean(await costUx.flushPendingPriceEdits(frm));
    }

    function flushPendingEdgeClicks(frm) {
        const guard = window.AlmdinaEdgeProfileDoubleClickGuard;
        if (!guard || typeof guard.flushPendingClick !== "function") return false;
        return Boolean(guard.flushPendingClick(frm));
    }

    function flushPendingMeasurements(frm) {
        // Apply a delayed edge-toggle before reading dirty/save state so a
        // rapid last click is not lost when the user hits Save immediately.
        flushPendingEdgeClicks(frm);
        const owner = window.AlmdinaDoorCuttingFastEntry;
        if (!owner || typeof owner.flush !== "function") return false;
        return Boolean(owner.flush(frm));
    }

    function documentIsDirty(frm) {
        return Boolean(frm && frm.is_dirty && frm.is_dirty());
    }

    // Frappe v16.33.1 form.save() only rejects when on_error is provided. A
    // validate/before_save failure otherwise leaves the returned Promise
    // pending forever while the outer .catch only logs. Callers that await
    // bare frm.save() therefore never clear edit-session busy/phase state.
    function saveDocument(frm, saveAction, confirmResponse = null) {
        if (!frm || typeof frm.save !== "function") {
            return Promise.reject(new Error("Form save is unavailable."));
        }
        return new Promise((resolve, reject) => {
            let settled = false;
            let acknowledged = false;
            const finish = (ok, reason) => {
                if (settled) return;
                settled = true;
                if (ok) resolve(true);
                else reject(reason || new Error("Save failed."));
            };
            const action = saveAction || "Save";
            try {
                const pending = frm.save(
                    action,
                    (response) => {
                        if (response && response.exc) {
                            finish(false, response.exc);
                        } else if (confirmResponse) {
                            acknowledged = confirmResponse(response);
                        }
                    },
                    null,
                    () => finish(false, new Error("Save failed."))
                );
                Promise.resolve(pending).then(
                    () => {
                        if (settled) return;
                        if (documentIsDirty(frm) || (confirmResponse && !acknowledged)) {
                            finish(false, new Error("Save did not persist changes."));
                            return;
                        }
                        finish(true);
                    },
                    (error) => finish(false, error)
                );
            } catch (error) {
                finish(false, error);
            }
        });
    }

    async function persistDirtyDocument(frm) {
        if (!frm || typeof frm.save !== "function" || !documentIsDirty(frm)) return true;
        const visit = captureSaveVisit(frm);
        try {
            await saveDocument(frm, "Save", response => Boolean(acknowledgedSaveVersion(frm, visit, response)));
        } catch (error) {
            return false;
        }
        return visit.isCurrent() && !documentIsDirty(frm);
    }

    async function commitEditSession(frm) {
        if (!frm || frm.is_new()) {
            if (frm && typeof frm.save === "function") {
                try {
                    await saveDocument(frm);
                } catch (error) {
                    return false;
                }
                return !documentIsDirty(frm);
            }
            return false;
        }

        const visit = captureSaveVisit(frm);
        flushPendingMeasurements(frm);

        if (!isEditSessionActive(frm)) {
            // Never call bare frm.save() on a clean doc — Frappe shows
            // "No changes in document" and confuses price/API workflows.
            if (documentIsDirty(frm) && typeof frm.save === "function") {
                try {
                    await flushPendingCostPriceEdits(frm);
                } catch (error) {
                    console.error("Failed to flush pending piece prices", error);
                    return false;
                }
                if (!visit.isCurrent()) return false;
                flushPendingMeasurements(frm);
                if (documentIsDirty(frm)) {
                    return persistDirtyDocument(frm);
                }
            }
            return true;
        }

        try {
            await flushPendingCostPriceEdits(frm);
        } catch (error) {
            console.error("Failed to flush pending piece prices", error);
            return false;
        }

        if (!visit.isCurrent()) return false;
        flushPendingMeasurements(frm);

        // Price-only edits are persisted by the pricing APIs. Avoid frm.save()
        // when nothing else is dirty — that was causing the Save error.
        if (documentIsDirty(frm)) {
            frm.__almdina_lock_after_save = true;
            const saved = await persistDirtyDocument(frm);
            if (!visit.isCurrent()) return false;
            if (!saved) {
                frm.__almdina_lock_after_save = false;
                return false;
            }
            // Frappe resolves frm.save() before after_save finishes, so the
            // coordinator must not wait on captureEditSessionPresence().
            if (captureEditSessionPresence(frm)) {
                lockEditSession(frm, { silent: true });
            }
            return !captureEditSessionPresence(frm);
        }
        lockEditSession(frm);
        return !captureEditSessionPresence(frm);
    }

    async function persistOrderEditCheckpoint(frm) {
        if (!frm || frm.is_new() || !orderCanEdit(frm)) return false;
        const visit = captureSaveVisit(frm);
        flushPendingMeasurements(frm);
        if (!documentIsDirty(frm)) return true;
        if (typeof frm.save !== "function") return false;

        // Plan recalculation needs current piece rows in the database, but this
        // automatic checkpoint must not mean "finish editing". The ordinary Save
        // button still locks the session; only this explicit internal checkpoint
        // preserves it across the save/reload cycle.
        await flushPendingCostPriceEdits(frm);
        if (!visit.isCurrent() || !orderCanEdit(frm)) return false;
        flushPendingMeasurements(frm);
        if (!documentIsDirty(frm)) return true;
        markEditSessionSticky(frm);
        const intent = { visit, acknowledged: null };
        checkpointIntents.set(frm, intent);
        frm.__almdina_preserve_edit_session_after_save = true;
        window.AlmdinaDocumentContext?.registerCleanup?.(frm, "dco-order-checkpoint-save", () =>
            finishCheckpointIntent(frm, intent));
        try {
            await saveDocument(frm, "Save", response => {
                if (checkpointIntents.get(frm) !== intent || !visit.isCurrent()) return false;
                intent.acknowledged = acknowledgedSaveVersion(frm, visit, response);
                return Boolean(intent.acknowledged);
            });
            return visit.isCurrent() && !documentIsDirty(frm);
        } catch (error) {
            finishCheckpointIntent(frm, intent);
            return false;
        }
    }

    function confirmEditSession(frm) {
        return lockEditSession(frm);
    }

    function installEditSessionButtons(frm) {
        removeEditSessionButtons(frm);
    }

    function renderRevisionState(frm) {
        const state = revisionState(frm);
        if (state === "Pending Activation") {
            frm.set_intro(
                translate("This is an inactive edit copy. It can be prepared and reviewed, but it will not be sent to production before it is approved and safely replaces the previous copy."),
                "orange"
            );
            return;
        }
        if (state === "Superseded") {
            frm.set_intro(
                translate("This is a historical copy that was replaced by a newer copy. It is for reading and documentation only."),
                "red"
            );
            return;
        }
        if (frm.doc.revision_of) {
            frm.set_intro(
                translate("This is the current copy in the order revision chain."),
                "green"
            );
            return;
        }
        if (
            canOfferEditSession(frm)
            && !isEditSessionActive(frm)
            && !DRAFT_LIKE.has(frm.doc.status || "Draft")
        ) {
            frm.set_intro(
                translate("The fields are locked. Press Edit to open the fields, then Save to apply the edit and lock them again."),
                "blue"
            );
        }
    }

    function createRevision(frm, reason = "") {
        return frappe.call({
            method: "almdina_erp.almdina_erp.services.order_revision_service.create_order_revision",
            args: {
                order_name: frm.doc.name,
                reason: String(reason || "").trim(),
            },
            freeze: true,
            freeze_message: translate("Creating an independent edit copy..."),
        }).then(response => {
            const data = response.message || {};
            if (!data.name) return;
            frappe.show_alert({
                message: data.already_exists
                    ? translate("An edit copy is already linked to this order.")
                    : translate("A draft copy was created and the original order and plan were kept."),
                indicator: data.already_exists ? "orange" : "green",
            }, 6);
            frappe.set_route("Form", "Door Cutting Order", data.name);
        });
    }

    function openRevision(frm) {
        frappe.prompt(
            [{
                fieldname: "reason",
                fieldtype: "Small Text",
                label: translate("Reason for creating the edit copy (optional)"),
                description: translate("Creates an independent draft document without editing the current order directly."),
                reqd: 0,
            }],
            values => createRevision(frm, values.reason),
            translate("Create an edit copy"),
            translate("Create the draft copy")
        );
    }

    installEditPolicy();
    installEditSessionAbandonGuard();
    frappe.almdina.openOrderRevisionDialog = openRevision;
    frappe.almdina.createOrderRevision = createRevision;

    frappe.ui.form.on("Door Cutting Order", {
        onload(frm) {
            hydrateEditSession(frm);
            adoptHydratedOrderEditSession(frm);
        },
        before_save(frm) {
            if (frm.is_new()) nativeEditVisits.delete(frm);
            else nativeEditVisits.set(frm, captureSaveVisit(frm));
        },
        after_save(frm, doctype, savedName) {
            const visit = nativeEditVisits.get(frm);
            if ((savedName && savedName !== frm.doc.name)
                || (visit && (!visit.isCurrent() || visit.modified === frm.doc.modified || documentIsDirty(frm)))) return;
            const intent = checkpointIntents.get(frm);
            if (intent?.visit.isCurrent() && !intent.acknowledged) return;
            const preserveSession = !frm._almdinaDocumentVisitDeparted
                && intent?.visit.isCurrent()
                && intent.acknowledged === frm.doc.modified;
            if (intent && !preserveSession) finishCheckpointIntent(frm, intent);
            if (preserveSession && isEditSessionActive(frm)) {
                // Keep the acknowledged version for duplicate native hooks.
                frm.__almdina_preserve_edit_session_after_save = false;
                frm.__almdina_lock_after_save = false;
                markEditSessionSticky(frm);
                applyEditableFields(frm);
                schedulePrimaryActionSync(frm);
                scheduleDependentUxRefresh(frm);
                return;
            }

            const shouldLock = Boolean(frm.__almdina_lock_after_save)
                || (isEditSessionActive(frm) && !frm.is_new() && canOfferEditSession(frm));
            frm.__almdina_lock_after_save = false;
            if (shouldLock && isEditSessionActive(frm)) {
                // Native Frappe save already shows the success notification. Keep
                // this path quiet so one user action produces one success toast.
                lockEditSession(frm, { silent: true });
            }
        },
        refresh(frm) {
            const leftEdit = Boolean(frm.__almdina_edit_session_abandoned);
            const wasEditable = isEditSessionActive(frm);
            hydrateEditSession(frm);
            adoptHydratedOrderEditSession(frm);
            const editable = isEditSessionActive(frm);

            applyEditableFields(frm);
            renderRevisionState(frm);
            removeEditSessionButtons(frm);

            const createCopyLabel = translate("Create an edit copy");
            frm.remove_custom_button(createCopyLabel, revisionGroup());
            frm.remove_custom_button(createCopyLabel, LEGACY_REVISION_GROUP);
            frm.remove_custom_button(createCopyLabel, LEGACY_LIFECYCLE_GROUP);
            frm.remove_custom_button("إنشاء نسخة تعديل", LEGACY_REVISION_GROUP);
            frm.remove_custom_button("إنشاء نسخة تعديل", LEGACY_LIFECYCLE_GROUP);

            if (frm.doc.revision_of) {
                frm.add_custom_button(translate("Open the original order"), () => {
                    frappe.set_route("Form", "Door Cutting Order", frm.doc.revision_of);
                }, revisionGroup());
            }

            if (frm.doc.superseded_by) {
                frm.add_custom_button(translate("Open the edit copy"), () => {
                    frappe.set_route("Form", "Door Cutting Order", frm.doc.superseded_by);
                }, revisionGroup());
                schedulePrimaryActionSync(frm);
                if (editable || wasEditable || leftEdit) {
                    scheduleDependentUxRefresh(frm);
                }
                return;
            }

            installEditSessionButtons(frm);
            schedulePrimaryActionSync(frm);

            if (canCreateRevision(frm) && !canOfferEditSession(frm)) {
                frm.add_custom_button(
                    translate("Create an edit copy"),
                    () => openRevision(frm),
                    revisionGroup()
                );
            }

            // Re-sync grids when entering/leaving edit mode, including re-entry after back.
            if (editable || wasEditable || leftEdit) {
                scheduleDependentUxRefresh(frm);
            }
        },
    });

    window.addEventListener("almdina:permissions-updated", () => {
        const frm = window.cur_frm;
        if (!frm || frm.doctype !== "Door Cutting Order") return;
        if (!canOfferEditSession(frm)) {
            const coordinator = window.AlmdinaDcoEditSessionCoordinator;
            if (coordinator && typeof coordinator.activeKind === "function" && coordinator.activeKind(frm) === "order") {
                coordinator.cancel(frm, "order");
                return;
            }
            setEditSession(frm, false);
        }
        applyEditableFields(frm);
        installEditSessionButtons(frm);
        schedulePrimaryActionSync(frm);
    });

    async function cancelOrderEditSession(frm, session) {
        if (!isEditSessionActive(frm)) return false;
        if (session?.rollbackStart) return lockEditSession(frm, { silent: true });
        const checkpoint = window.AlmdinaDcoRecovery?.LocalCheckpoint;
        if (checkpoint?.beforeEditCancel && await checkpoint.beforeEditCancel(frm) !== true) return false;
        lockEditSession(frm, { silent: true });
        await frm.reload_doc();
        return true;
    }

    const editSessionCoordinator = window.AlmdinaDcoEditSessionCoordinator;
    if (editSessionCoordinator && typeof editSessionCoordinator.register === "function") {
        editSessionCoordinator.register("order", {
            canStart: canOfferEditSession,
            start(frm) {
                enterEditSession(frm);
                return captureEditSessionPresence(frm);
            },
            async save(frm) {
                return Boolean(await commitEditSession(frm));
            },
            cancel: cancelOrderEditSession,
            isDirty(frm) {
                return Boolean(frm && frm.is_dirty && frm.is_dirty());
            },
        });
    }

    function coordinated(command, frm, fallback) {
        const coordinator = window.AlmdinaDcoEditSessionCoordinator;
        if (!coordinator || typeof coordinator[command] !== "function") return fallback(frm);
        return coordinator[command](frm, "order");
    }

    window.AlmdinaOrderRevisionUX = Object.freeze({
        canCreateRevision,
        canOfferEditSession,
        canShowEditAction,
        createRevision,
        applyImmutableFields: applyEditableFields,
        isEditableDraft: orderCanEdit,
        isEditSessionActive,
        markEditSessionRecalculated,
        invalidateEditSessionRecalculation,
        markEditSessionSticky,
        persistOrderEditCheckpoint,
        openRevision,
        enterEditSession: frm => coordinated("start", frm, enterEditSession),
        activateEditSessionQuietly,
        confirmEditSession,
        lockEditSession,
        commitEditSession: frm => coordinated("save", frm, commitEditSession),
        cancelEditSession: frm => coordinated("cancel", frm, cancelOrderEditSession),
        syncPrimaryAction,
        schedulePrimaryActionSync,
        scheduleDependentUxRefresh,
        captureEditSessionPresence,
        restorePrimaryAfterPlanEngine,
        ensureLockedPrimaryAction,
        abandonStoredEditSession,
        endOrderVisit,
    });
})();
